// Connects one chat panel with the reader it belongs to. Holds everything that
// must survive a reload of the panel, such as the draft.

import { inQuotes } from "../../shared/format.ts";
import type { ChatActions, ChatHost, ChatState, NoteTask } from "../../shared/host.ts";
import { placeOf, placesIn } from "../../shared/places.ts";
import type {
  Attachment,
  Conversation,
  ImageAttachment,
  Location,
  PaperRef,
  SourceLocation,
  TextAttachment,
  TurnError,
} from "../../shared/types.ts";
import { modelList, onModelsChange, refreshModels } from "../claude/models.ts";
import { Run, toTurnError, usage } from "../claude/run.ts";
import {
  ask,
  isRunning,
  moveConversation,
  openInClaudeApp,
  type ReaderContext,
  renameConversation,
  resumeCommand,
  retry,
  stop,
} from "../conversations/service.ts";
import {
  deleteImage,
  loadImage,
  onConversationsChange,
  paperId,
  saveConversation,
  saveImage,
} from "../conversations/store.ts";
import { saveSummary } from "../conversations/summary.ts";
import { errorMessage, logError, newId } from "../env.ts";
import { encodeImage, type RenderedImage, toPng } from "../images.ts";
import { openItem } from "../notes/library.ts";
import { listConversations, noteOf, removeConversation } from "../notes/sync.ts";
import { prefs } from "../prefs.ts";
import { type Capture, cancelCapture, capturePage, captureRegion } from "../reader/capture.ts";
import { loadDocument, paperOf, shortCitation } from "../reader/document.ts";
import { currentPageIndex, openFile, pageLabels, showSource } from "../reader/view.ts";
import { chooseFolder, confirm, confirmFolder, promptText } from "./dialogs.ts";
import { removeMark } from "./remove-mark.ts";
import { openSettings } from "./settings.ts";

const controllers = new WeakMap<object, ChatController>();

/** The controller of a reader. It lives as long as the reader does. */
export function controllerFor(reader: any): ChatController {
  let controller = controllers.get(reader);
  if (!controller) {
    controller = new ChatController(reader);
    controllers.set(reader, controller);
  }
  return controller;
}

/** Whether an open document has a question that was started but not sent. */
export function hasUnsentQuestion(): boolean {
  return Zotero.Reader._readers.some((reader: any) => controllers.get(reader)?.hasDraft);
}

export class ChatController implements ChatHost {
  readonly actions: ChatActions;
  private reader: any;
  private attachment: any;
  private conversation: Conversation | null = null;
  private conversations: Conversation[] = [];
  /** Where the user was when a selection started a new conversation. */
  private previous: Conversation | null = null;
  private draftText = "";
  private draftAttachments: Attachment[] = [];
  /** Settings for a conversation that has no messages yet. */
  private next = newConversationSettings();
  private target: ChatState["target"] = null;
  private problem: TurnError | null = null;
  private working: string | null = null;
  private noteTask: NoteTask | null = null;
  private noteRun: Run | null = null;
  private listeners = new Set<() => void>();
  private stopObserving: (() => void)[] = [];

  constructor(reader: any) {
    this.reader = reader;
    this.attachment = Zotero.Items.get(reader.itemID);
    this.actions = this.createActions();
    void this.loadConversations();
  }

  // ChatHost

  subscribe(listener: () => void): () => void {
    if (!this.listeners.size) this.observe();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        for (const stopObserving of this.stopObserving.splice(0)) stopObserving();
      }
    };
  }

  getState(): ChatState {
    const { conversation } = this;
    const settings = conversation ?? this.next;
    return {
      attachmentKey: this.attachment.key,
      pageLabels: pageLabels(this.reader),
      canAttachPage: this.attachment.isPDFAttachment(),
      conversation,
      conversations: this.conversations
        .map(({ id, title, updatedAt, messages }) => ({
          id,
          title,
          updatedAt,
          running: isRunning(id),
          places: placesIn(messages),
        }))
        .sort((a, b) => b.updatedAt - a.updatedAt),
      previous: this.previous && { id: this.previous.id, title: this.previous.title },
      running: conversation !== null && isRunning(conversation.id),
      draft: { text: this.draftText, attachments: this.draftAttachments },
      location: settings.location,
      recentFolders: prefs.trustedFolders,
      model: settings.model,
      effort: settings.effort,
      models: modelList(),
      billingMode: prefs.billingMode,
      usage: usage(),
      quickPrompts: prefs.quickPrompts,
      markStyle: prefs.markStyle,
      target: this.target,
      problem: this.problem,
      working: this.working,
      canSaveNotes: this.attachment.isEditable(),
      noteTask: this.noteTask,
    };
  }

  get hasDraft(): boolean {
    return this.draftText.trim() !== "" || this.draftAttachments.length > 0;
  }

  // Called from the reader

  addText(attachment: Omit<TextAttachment, "id" | "kind">): void {
    this.addAttachment({ id: newId(), kind: "text", ...attachment });
  }

  async addCapture(capture: Capture, origin: ImageAttachment["origin"]): Promise<void> {
    await this.addImage(capture.image, origin, capture.source);
  }

  /** Starts a region selection. Returns true if the user captured something. */
  async captureRegion(): Promise<boolean> {
    const capture = await captureRegion(this.reader, this.attachment.key);
    if (capture) await this.addCapture(capture, "region");
    return capture !== null;
  }

  async attachPage(pageIndex: number): Promise<void> {
    await this.addCapture(await capturePage(this.reader, pageIndex, this.attachment.key), "page");
  }

  /** Shows a question, for example the one behind a mark in the document. */
  async openAt(conversationId: string, messageId?: string): Promise<void> {
    await this.refreshList();
    this.actions.openConversation(conversationId, messageId);
  }

  /** Removes a mark from the document, and what the user asked there if they want that. */
  async removeMark(place: string): Promise<void> {
    await this.refreshList();
    await removeMark(this.window, this.conversations, place);
    await this.refreshList();
  }

  // Internals

  /** Another one as soon as the user creates a parent item for the file. */
  private get paper(): PaperRef {
    return paperOf(this.attachment);
  }

  private observe(): void {
    this.stopObserving = [
      onConversationsChange((paper) => {
        if (paperId(paper) === paperId(this.paper)) void this.refreshList();
      }),
      prefs.observe(() => {
        if (!this.conversation) this.next = { ...newConversationSettings(), ...this.nextOverrides };
        this.changed();
      }),
      onModelsChange(() => this.changed()),
    ];
    refreshModels();
  }

  /** What the user chose for the next conversation, on top of the defaults. */
  private nextOverrides: Partial<Settings> = {};

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  private async loadConversations(): Promise<void> {
    await this.refreshList();
    const latest = this.conversations[0];
    if (this.conversation || !latest) return;
    // Continue where the user left off, unless they have selected something new in the meantime.
    if (this.hasSelection) this.startAfter(latest);
    else this.conversation = latest;
    this.changed();
  }

  /** Whether the draft is about a place in the document. */
  private get hasSelection(): boolean {
    return this.draftAttachments.some(({ source }) => source);
  }

  private async refreshList(): Promise<void> {
    const before = this.conversations;
    this.conversations = await listConversations(this.paper);
    const { conversation } = this;
    // It can have been deleted in another place. A new one is not in the list yet.
    if (conversation && before.includes(conversation) && !this.conversations.includes(conversation)) {
      this.conversation = null;
    }
    if (this.previous && before.includes(this.previous) && !this.conversations.includes(this.previous)) {
      this.previous = null;
    }
    this.changed();
  }

  private addAttachment(attachment: Attachment): void {
    // A selection starts a new conversation. More of them can join it until the user asks.
    if (attachment.source && this.conversation && !this.hasSelection) this.startAfter(this.conversation);
    this.draftAttachments = [...this.draftAttachments, attachment];
    this.changed();
    // The text is needed as soon as the user asks, so start reading it now.
    loadDocument(this.attachment).catch(logError);
  }

  private async addImage(
    image: RenderedImage,
    origin: ImageAttachment["origin"],
    source?: ImageAttachment["source"],
  ): Promise<void> {
    const id = await saveImage(this.paper, image.data);
    this.addAttachment({
      id,
      kind: "image",
      origin,
      width: image.width,
      height: image.height,
      ...(source ? { source } : {}),
    });
  }

  /** Clears the chat for a new conversation. It is created when the user asks. */
  private startConversation(settings: Partial<Settings> = {}): void {
    this.conversation = null;
    this.previous = null;
    this.nextOverrides = settings;
    this.next = { ...newConversationSettings(), ...settings };
    this.problem = null;
  }

  /** The same, but the user can go back to the conversation before it. */
  private startAfter(conversation: Conversation): void {
    this.startConversation({ model: conversation.model, effort: conversation.effort });
    this.previous = conversation;
  }

  private createConversation(): Conversation {
    const now = Date.now();
    return {
      schema: 1,
      id: newId(),
      paper: this.paper,
      title: "",
      location: this.next.location,
      session: null,
      model: this.next.model,
      effort: this.next.effort,
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
  }

  private async send(text: string): Promise<void> {
    if (!text.trim() && !this.draftAttachments.length) return;
    if (!this.canAsk()) return;

    const conversation = (this.conversation ??= this.createConversation());
    this.previous = null;
    const attachments = this.draftAttachments;
    this.draftText = "";
    this.draftAttachments = [];
    this.problem = null;
    await ask(conversation, { ...this.readerContext(), text, attachments });
  }

  private async retry(): Promise<void> {
    if (this.conversation && this.canAsk()) await retry(this.conversation, this.readerContext());
  }

  /** Claude is free, and the user trusts the folder that the conversation is in. */
  private canAsk(): boolean {
    if (this.conversation && isRunning(this.conversation.id)) return false;
    const { location } = this.conversation ?? this.next;
    return location.type === "none" || confirmFolder(this.window, location.path);
  }

  private readerContext(): ReaderContext {
    return {
      loadDocument: () => loadDocument(this.attachment),
      currentPage: currentPageIndex(this.reader),
      citation: shortCitation(this.attachment),
    };
  }

  private async setLocation(location: Location): Promise<void> {
    if (location.type === "folder" && !confirmFolder(this.window, location.path)) return;
    const { conversation } = this;
    if (!conversation) {
      this.nextOverrides = { ...this.nextOverrides, location };
      this.next = { ...this.next, location };
      this.changed();
      return;
    }
    if (sameLocation(conversation.location, location)) return;
    if (
      location.type === "none" &&
      conversation.session?.started &&
      !confirm(
        this.window,
        "Move to No folder?",
        "Claude Code gives this conversation an empty folder of its own and remembers that folder as trusted.",
        "Move",
      )
    ) {
      return;
    }
    const problem = await this.during("Moving the conversation…", () => moveConversation(conversation, location));
    if (problem) this.report(new Error(problem));
  }

  private async saveAsNote(ids: string[], wish: string): Promise<void> {
    const [first, ...others] = this.conversations.filter(({ id }) => ids.includes(id));
    if (!first || this.noteRun) return;
    const run = new Run();
    this.noteRun = run;
    this.problem = null;
    const show = (task: NoteTask | null) => {
      if (this.noteRun !== run) return;
      this.noteTask = task;
      this.changed();
    };
    show({ state: "reading" });
    try {
      const { model, effort } = this.conversation ?? this.next;
      const summary = await saveSummary(run, {
        conversations: [first, ...others],
        wish,
        document: await loadDocument(this.attachment),
        model,
        effort,
        onWriting: () => show({ state: "writing" }),
      });
      show(summary && { state: "saved", ...summary });
    } catch (error) {
      if (!run.stopped) this.problem = toTurnError(error);
      show(null);
    } finally {
      if (this.noteRun === run) this.noteRun = null;
    }
  }

  /** Shows what the panel is busy with while a task runs. */
  private async during<T>(description: string, task: () => Promise<T>): Promise<T> {
    this.working = description;
    this.changed();
    try {
      return await task();
    } finally {
      this.working = null;
      this.changed();
    }
  }

  private report(error: unknown): void {
    this.problem = { kind: "unknown", message: errorMessage(error) };
    this.changed();
  }

  private get window(): any {
    return this.reader._window;
  }

  private createActions(): ChatActions {
    const run = async (task: () => unknown): Promise<void> => {
      try {
        await task();
      } catch (error) {
        logError(error);
        this.report(error);
      }
    };
    const find = (id: string) => this.conversations.find((conversation) => conversation.id === id);

    return {
      send: (text) => run(() => this.send(text)),
      retry: () => run(() => this.retry()),
      stop: () => this.conversation && stop(this.conversation.id),
      setDraftText: (text) => {
        this.draftText = text;
        this.changed();
      },
      removeAttachment: (id) =>
        run(async () => {
          const attachment = this.draftAttachments.find((candidate) => candidate.id === id);
          this.draftAttachments = this.draftAttachments.filter((candidate) => candidate.id !== id);
          // Without the selection, there is no reason for a new conversation.
          if (this.previous && !this.hasSelection) this.actions.openConversation(this.previous.id);
          this.changed();
          if (attachment?.kind === "image") await deleteImage(this.paper, id);
        }),
      pasteImage: (data) => run(async () => this.addImage(await toPng(data), "pasted")),
      captureRegion: () =>
        run(async () => {
          if (!cancelCapture(this.reader)) await this.captureRegion();
        }),
      attachPage: () => run(() => this.attachPage(currentPageIndex(this.reader) ?? 0)),
      showSource: ({ source }) => run(() => source && this.show(source)),
      removeMark: (attachment) =>
        run(async () => {
          const place = placeOf(attachment);
          if (place) await this.removeMark(place);
        }),
      goToPage: (pageIndex, attachmentKey) => run(() => this.show({ attachmentKey, pageIndex })),
      newConversation: () => {
        this.startConversation();
        this.changed();
      },
      openConversation: (id, messageId) => {
        this.conversation = find(id) ?? this.conversation;
        this.previous = null;
        this.target = messageId ? { messageId } : null;
        this.problem = null;
        this.changed();
      },
      renameConversation: (id) =>
        run(async () => {
          const conversation = find(id);
          if (!conversation) return;
          const title = promptText(this.window, "Rename Conversation", "Title:", conversation.title);
          if (title) await renameConversation(conversation, title);
        }),
      deleteConversation: (id) =>
        run(async () => {
          const conversation = find(id);
          if (!conversation || isRunning(id)) return;
          const { title } = conversation;
          const confirmed = noteOf(conversation)
            ? confirm(
                this.window,
                "Move this conversation to the trash?",
                `${inQuotes(title)} goes to Zotero's trash together with its note, also on your other devices. ` +
                  "Restore the note there to get the conversation back.",
                "Move to Trash",
              )
            : confirm(
                this.window,
                "Delete this conversation?",
                `${inQuotes(title)} will be deleted from Zotero. This cannot be undone.\n\n` +
                  "The session in Claude Code is not deleted. Claude Code removes old sessions by itself.",
                "Delete",
              );
          if (!confirmed) return;
          await removeConversation(conversation);
          if (this.conversation === conversation) this.conversation = null;
          await this.refreshList();
        }),
      saveAsNote: (ids, wish) => run(() => this.saveAsNote(ids, wish)),
      dismissNoteTask: () => {
        this.noteRun?.stop();
        this.noteRun = null;
        this.noteTask = null;
        this.changed();
      },
      openNote: () =>
        run(async () => {
          const note = this.conversation && noteOf(this.conversation);
          if (!note) throw new Error("This conversation has no note yet.");
          await openItem(note);
        }),
      openItem: (key) =>
        run(async () => {
          const item = Zotero.Items.getByLibraryAndKey(this.paper.libraryID, key);
          if (!item || item.deleted) throw new Error("This is no longer in your library.");
          await openItem(item);
        }),
      setLocation: (location) => run(() => this.setLocation(location)),
      chooseFolder: () =>
        run(async () => {
          const path = await chooseFolder(this.window, "Choose a Folder for This Conversation");
          if (path) await this.setLocation({ type: "folder", path });
        }),
      refreshModels: () => refreshModels(),
      setModel: (model) => run(() => this.changeSettings({ model })),
      setEffort: (effort) => run(() => this.changeSettings({ effort })),
      setMarkStyle: prefs.setMarkStyle,
      openInClaude: () =>
        run(async () => {
          if (!this.conversation) throw new Error("Ask a question first. There is no conversation to open yet.");
          await openInClaudeApp(this.conversation);
        }),
      copyResumeCommand: () =>
        run(() => {
          const command = this.conversation && resumeCommand(this.conversation);
          if (!command) throw new Error("Ask a question first. There is no session to resume yet.");
          copyToClipboard(command);
        }),
      copyText: copyToClipboard,
      openLink: (url) => {
        if (/^https?:\/\//i.test(url)) Zotero.launchURL(url);
      },
      openSettings,
      dismissProblem: () => {
        this.problem = null;
        this.changed();
      },
      loadImage: async (id) => {
        const data = await loadImage(this.paper, id);
        if (!data) return "";
        const { type, base64 } = encodeImage(data);
        return `data:${type};base64,${base64}`;
      },
    };
  }

  private async changeSettings(changes: { model?: string; effort?: string }): Promise<void> {
    if (this.conversation) {
      Object.assign(this.conversation, changes);
      await saveConversation(this.conversation);
    } else {
      this.nextOverrides = { ...this.nextOverrides, ...changes };
      this.next = { ...this.next, ...changes };
    }
    this.changed();
  }

  /** Goes to a place in the open file, or in another file of the paper. */
  private async show(source: SourceLocation): Promise<void> {
    const { attachmentKey, position, pageIndex = 0 } = source;
    if (attachmentKey === this.attachment.key) return showSource(this.reader, source);
    const other = Zotero.Items.getByLibraryAndKey(this.paper.libraryID, attachmentKey);
    if (!other) throw new Error("This file is no longer in your library.");
    const { conversation } = this;
    const question = conversation?.messages.find(
      (message) => message.role === "user" && message.attachments.some((attachment) => attachment.source === source),
    );
    const reader = await openFile(other.id, position ? { position } : { pageIndex });
    // That file has a chat of its own. Let it show the same conversation.
    if (conversation) await controllerFor(reader).openAt(conversation.id, question?.id);
  }
}

interface Settings {
  location: Location;
  model: string;
  effort: string;
}

function newConversationSettings(): Settings {
  return {
    location: prefs.defaultFolder ? { type: "folder", path: prefs.defaultFolder } : { type: "none" },
    model: prefs.model,
    effort: prefs.effort,
  };
}

function sameLocation(a: Location, b: Location): boolean {
  return a.type === "folder" ? b.type === "folder" && a.path === b.path : b.type === "none";
}

function copyToClipboard(text: string): void {
  Zotero.Utilities.Internal.copyTextToClipboard(text);
}
