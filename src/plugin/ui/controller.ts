// The plugin's side of one chat. Holds everything that must survive a reload of
// the chat page, such as the draft. What is different for a document and for the
// library is in reader-controller.ts and library-controller.ts.

import { inQuotes } from "../../shared/format.ts";
import type { ChatActions, ChatHost, ChatState } from "../../shared/host.ts";
import { shownPapers } from "../../shared/messages.ts";
import { placesIn } from "../../shared/places.ts";
import type {
  Attachment,
  Conversation,
  ImageAttachment,
  Location,
  PaperRef,
  PaperStatus,
  TurnError,
} from "../../shared/types.ts";
import { modelList, onModelsChange, refreshModels } from "../claude/models.ts";
import { usage } from "../claude/run.ts";
import { answerRequest, requestsOf } from "../conversations/requests.ts";
import {
  ask,
  isRunning,
  moveConversation,
  openInClaudeApp,
  renameConversation,
  resumeCommand,
  retry,
  type Scene,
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
import type { Place } from "../conversations/tools.ts";
import { errorMessage, logError, newId } from "../env.ts";
import { encodeImage, type RenderedImage, toPng } from "../images.ts";
import { libraryAddress } from "../institution/access.ts";
import { openLibraryLink, showItems } from "../library/view.ts";
import { openItem } from "../notes/library.ts";
import { listConversations, noteOf, removeConversation } from "../notes/sync.ts";
import { addPapers, findFileWithUser, openPaper, openPaperPage } from "../papers/cards.ts";
import { loadShelves, onShelfChange, statusOf } from "../papers/shelf.ts";
import { prefs } from "../prefs.ts";
import { chooseFolder, confirm, confirmFolder, promptText } from "./dialogs.ts";
import { openSettings } from "./settings.ts";

/** What only one kind of chat has. */
type OwnState = Pick<
  ChatState,
  "about" | "attachmentKey" | "pageLabels" | "canAttachPage" | "canSaveNotes" | "noteTask"
>;
type OwnAction =
  | "dismissSelection"
  | "captureRegion"
  | "attachPage"
  | "showSource"
  | "removeMark"
  | "goToPage"
  | "saveAsNote"
  | "dismissNoteTask"
  | "openNote";

export abstract class ChatController implements ChatHost {
  abstract readonly actions: ChatActions;
  protected conversation: Conversation | null = null;
  protected conversations: Conversation[] = [];
  /** Where the user was when a selection started a new conversation. */
  protected previous: Conversation | null = null;
  protected draftAttachments: Attachment[] = [];
  /** Settings for a conversation that has no messages yet. */
  private next = newConversationSettings();
  protected problem: TurnError | null = null;
  private draftText = "";
  private target: ChatState["target"] = null;
  private working: string | null = null;
  private listeners = new Set<() => void>();
  private stopObserving: (() => void)[] = [];

  /** What the conversations are about. */
  protected abstract readonly paper: PaperRef;
  /** The window that dialogs belong to. */
  protected abstract readonly window: any;
  /** Where the papers go that the user or Claude adds. */
  protected abstract readonly place: Place;
  /** What is on the screen now, for a question about it. */
  protected abstract scene(): Scene;
  protected abstract ownState(): OwnState;

  /** The items in the library that the next question is about. */
  protected get selection(): PaperRef[] {
    return [];
  }

  // ChatHost

  subscribe(listener: () => void): () => void {
    if (!this.listeners.size) this.stopObserving = this.observe();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        for (const stopObserving of this.stopObserving.splice(0)) stopObserving();
      }
    };
  }

  getState(): ChatState {
    const { conversation, settings } = this;
    return {
      ...this.ownState(),
      conversation,
      conversations: this.conversations
        .map(({ id, title, updatedAt, messages }) => ({
          id,
          title,
          updatedAt,
          running: isRunning(id),
          waiting: requestsOf(id).length > 0,
          places: placesIn(messages),
        }))
        .sort((a, b) => b.updatedAt - a.updatedAt),
      previous: this.previous && { id: this.previous.id, title: this.previous.title },
      running: conversation !== null && isRunning(conversation.id),
      requests: conversation ? requestsOf(conversation.id) : [],
      draft: { text: this.draftText, attachments: this.draftAttachments },
      selection: this.selection,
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
      papers: this.paperStatuses(),
      addTo: this.place.name,
      canUseLibrary: prefs.libraryTools,
      canFindPapers: prefs.findPapers,
      hasLibraryAccess: libraryAddress() !== null,
    };
  }

  get hasDraft(): boolean {
    return this.draftText.trim() !== "" || this.draftAttachments.length > 0;
  }

  /** Shows a question, for example the one behind a mark in the document. */
  async openAt(conversationId: string, messageId?: string): Promise<void> {
    await this.refreshList();
    this.actions.openConversation(conversationId, messageId);
  }

  // Internals

  /** Follows what the chat shows. Returns functions that stop it. */
  protected observe(): (() => void)[] {
    refreshModels();
    return [
      onConversationsChange((paper) => {
        if (paperId(paper) === paperId(this.paper)) void this.refreshList();
      }),
      prefs.observe(() => {
        if (!this.conversation) this.next = { ...newConversationSettings(), ...this.nextOverrides };
        this.changed();
      }),
      onModelsChange(() => this.changed()),
      onShelfChange(() => this.changed()),
    ];
  }

  /** Those of the open conversation, or of the next one. */
  protected get settings(): Settings {
    return this.conversation ?? this.next;
  }

  /** What the user chose for the next conversation, on top of the defaults. */
  private nextOverrides: Partial<Settings> = {};

  protected changed(): void {
    for (const listener of this.listeners) listener();
  }

  /** Continues where the user left off, unless they have selected something new in the meantime. */
  protected async loadConversations(): Promise<void> {
    await this.refreshList();
    const latest = this.conversations[0];
    if (this.conversation || !latest) return;
    if (this.hasSelection) this.startAfter(latest);
    else this.conversation = latest;
    this.changed();
  }

  /** Whether the draft is about a place in the document. */
  protected get hasSelection(): boolean {
    return this.draftAttachments.some(({ source }) => source);
  }

  protected async refreshList(): Promise<void> {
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

  /** What is known about the papers on the cards. The index of the library is only read when there are some. */
  private paperStatuses(): Record<string, PaperStatus> {
    const cards = this.conversation ? shownPapers(this.conversation.messages) : [];
    if (!cards.length) return {};
    const { libraryID } = this.place;
    loadShelves(libraryID).catch(logError);
    return Object.fromEntries(cards.map((card) => [card.id, statusOf(card, libraryID)]));
  }

  protected addAttachment(attachment: Attachment): void {
    this.draftAttachments = [...this.draftAttachments, attachment];
    this.changed();
  }

  protected async addImage(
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
  protected startAfter(conversation: Conversation): void {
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
    await ask(conversation, { text, attachments, selection: this.selection }, this.scene());
  }

  private async retry(): Promise<void> {
    if (this.conversation && this.canAsk()) await retry(this.conversation, this.scene());
  }

  /** Claude is free, and the user trusts the folder that the conversation is in. */
  private canAsk(): boolean {
    if (this.conversation && isRunning(this.conversation.id)) return false;
    const { location } = this.settings;
    return location.type === "none" || confirmFolder(this.window, location.path);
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

  /** Runs a task for the user, and shows them what went wrong. */
  protected async attempt(task: () => unknown): Promise<void> {
    try {
      await task();
    } catch (error) {
      logError(error);
      this.report(error);
    }
  }

  /** What the user can do in every chat. */
  protected commonActions(): Omit<ChatActions, OwnAction> {
    const run = (task: () => unknown) => this.attempt(task);
    const find = (id: string) => this.conversations.find((conversation) => conversation.id === id);
    const cards = (ids: string[]) => {
      const shown = this.conversation ? shownPapers(this.conversation.messages) : [];
      return ids.flatMap((id) => shown.find((card) => card.id === id) ?? []);
    };

    return {
      send: (text) => run(() => this.send(text)),
      retry: () => run(() => this.retry()),
      stop: () => this.conversation && stop(this.conversation.id),
      answerRequest: (id, answer) => this.conversation && answerRequest(this.conversation.id, id, answer),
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
      openItem: ({ key, place }) =>
        run(async () => {
          const item = Zotero.Items.getByLibraryAndKey(place?.libraryID ?? this.paper.libraryID, key);
          if (!item || item.deleted) throw new Error("This is no longer in your library.");
          await openItem(item);
        }),
      showItems: (items) => run(() => showItems(items)),
      addPapers: (ids) => run(() => addPapers(cards(ids), this.place)),
      openPaper: (id) => run(() => Promise.all(cards([id]).map((card) => openPaper(card, this.place)))),
      openPaperPage: (id) => run(() => cards([id]).forEach((card) => openPaperPage(card, this.place))),
      findPaperFile: (id) => run(() => Promise.all(cards([id]).map((card) => findFileWithUser(card, this.place)))),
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
      openLink: (url) => run(() => (/^https?:\/\//i.test(url) ? Zotero.launchURL(url) : openLibraryLink(url))),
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
