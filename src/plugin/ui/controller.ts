// Connects one chat panel with the reader it belongs to. Holds everything that
// must survive a reload of the panel, such as the draft.

import type { ChatActions, ChatHost, ChatState } from "../../shared/host.ts";
import type {
  Attachment,
  Conversation,
  ImageAttachment,
  Location,
  PaperRef,
  TextAttachment,
  TurnError,
} from "../../shared/types.ts";
import {
  ask,
  isRunning,
  moveConversation,
  onConversationChange,
  openInClaudeApp,
  type ReaderContext,
  renameConversation,
  resumeCommand,
  retry,
  stop,
  toBase64,
  usage,
} from "../conversations/service.ts";
import { deleteConversation, deleteImage, listConversations, loadImage, saveConversation, saveImage } from "../conversations/store.ts";
import { errorMessage, logError, newId } from "../env.ts";
import { prefs } from "../prefs.ts";
import { type Capture, cancelCapture, capturePage, captureRegion } from "../reader/capture.ts";
import { loadDocument, paperOf, shortCitation } from "../reader/document.ts";
import { currentPageIndex, pageLabels, type RenderedImage, showSource, toPng } from "../reader/view.ts";
import { chooseFolder, confirm, confirmFolder, promptText } from "./dialogs.ts";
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

export class ChatController implements ChatHost {
  readonly actions: ChatActions;
  private reader: any;
  private attachment: any;
  private paper: PaperRef;
  private conversation: Conversation | null = null;
  private conversations: Conversation[] = [];
  private draftText = "";
  private draftAttachments: Attachment[] = [];
  /** Settings for a conversation that has no messages yet. */
  private next = newConversationSettings();
  private problem: TurnError | null = null;
  private working: string | null = null;
  private listeners = new Set<() => void>();
  private stopObserving: (() => void)[] = [];

  constructor(reader: any) {
    this.reader = reader;
    this.attachment = Zotero.Items.get(reader.itemID);
    this.paper = paperOf(this.attachment);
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
      pageLabels: pageLabels(this.reader),
      canAttachPage: this.attachment.isPDFAttachment(),
      conversation,
      conversations: this.conversations
        .map(({ id, title, updatedAt }) => ({ id, title, updatedAt, running: isRunning(id) }))
        .sort((a, b) => b.updatedAt - a.updatedAt),
      running: conversation !== null && isRunning(conversation.id),
      draft: { text: this.draftText, attachments: this.draftAttachments },
      location: settings.location,
      recentFolders: prefs.trustedFolders,
      model: settings.model,
      effort: settings.effort,
      billingMode: prefs.billingMode,
      usage: usage(),
      quickPrompts: prefs.quickPrompts,
      problem: this.problem,
      working: this.working,
    };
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

  // Internals

  private observe(): void {
    this.stopObserving = [
      onConversationChange((changed) => {
        if (changed.paper.libraryID !== this.paper.libraryID || changed.paper.key !== this.paper.key) return;
        if (!this.conversations.includes(changed)) void this.refreshList();
        this.changed();
      }),
      prefs.observe(() => {
        if (!this.conversation) this.next = { ...newConversationSettings(), ...this.nextOverrides };
        this.changed();
      }),
    ];
  }

  /** What the user chose for the next conversation, on top of the defaults. */
  private nextOverrides: Partial<ReturnType<typeof newConversationSettings>> = {};

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  private async loadConversations(): Promise<void> {
    await this.refreshList();
    // Continue where the user left off.
    this.conversation ??= this.conversations[0] ?? null;
    this.changed();
  }

  private async refreshList(): Promise<void> {
    this.conversations = await listConversations(this.paper);
    this.changed();
  }

  private addAttachment(attachment: Attachment): void {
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
          this.changed();
          if (attachment?.kind === "image") await deleteImage(this.paper, id);
        }),
      pasteImage: (data) => run(async () => this.addImage(await toPng(this.window, data), "pasted")),
      captureRegion: () =>
        run(async () => {
          if (!cancelCapture(this.reader)) await this.captureRegion();
        }),
      attachPage: () => run(() => this.attachPage(currentPageIndex(this.reader) ?? 0)),
      showSource: (attachment) => run(() => attachment.source && this.showSource(attachment)),
      goToPage: (pageIndex) => run(() => this.reader.navigate({ pageIndex })),
      newConversation: () => {
        this.conversation = null;
        this.nextOverrides = {};
        this.next = newConversationSettings();
        this.problem = null;
        this.changed();
      },
      openConversation: (id) => {
        this.conversation = find(id) ?? this.conversation;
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
          const confirmed = confirm(
            this.window,
            "Delete this conversation?",
            `“${conversation.title}” will be deleted from Zotero. This cannot be undone.\n\n` +
              "The session in Claude Code is not deleted. Claude Code removes old sessions by itself.",
            "Delete",
          );
          if (!confirmed) return;
          await deleteConversation(conversation);
          if (this.conversation === conversation) this.conversation = null;
          await this.refreshList();
        }),
      setLocation: (location) => run(() => this.setLocation(location)),
      chooseFolder: () =>
        run(async () => {
          const path = await chooseFolder(this.window, "Choose a Folder for This Conversation");
          if (path) await this.setLocation({ type: "folder", path });
        }),
      setModel: (model) => run(() => this.changeSettings({ model })),
      setEffort: (effort) => run(() => this.changeSettings({ effort })),
      openInClaude: () =>
        run(() =>
          this.during("Opening the Claude app…", async () => {
            if (!this.conversation) throw new Error("Ask a question first. There is no conversation to open yet.");
            await openInClaudeApp(this.conversation);
          }),
        ),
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
        return data ? `data:image/png;base64,${toBase64(data)}` : "";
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

  private async showSource(attachment: Attachment): Promise<void> {
    const source = attachment.source!;
    if (source.attachmentKey === this.attachment.key) return showSource(this.reader, source);
    // The selection comes from another file of the same paper.
    const other = Zotero.Items.getByLibraryAndKey(this.paper.libraryID, source.attachmentKey);
    if (!other) throw new Error("The file this selection came from is no longer in your library.");
    await Zotero.Reader.open(
      other.id,
      source.position ? { position: source.position } : { pageIndex: source.pageIndex ?? 0 },
    );
  }
}

function newConversationSettings(): { location: Location; model: string; effort: string } {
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
