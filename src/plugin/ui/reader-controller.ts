// The chat about the document in one reader.

import type { ChatActions, NoteTask } from "../../shared/host.ts";
import { placeOf } from "../../shared/places.ts";
import type { Attachment, ImageAttachment, PaperRef, SourceLocation, TextAttachment } from "../../shared/types.ts";
import { Run, toTurnError } from "../claude/run.ts";
import type { PaperScene } from "../conversations/service.ts";
import { saveSummary } from "../conversations/summary.ts";
import type { Place } from "../conversations/tools.ts";
import { logError, newId } from "../env.ts";
import { openPlace, placeFor } from "../library/view.ts";
import { openItem } from "../notes/library.ts";
import { noteOf } from "../notes/sync.ts";
import { type Capture, cancelCapture, capturePage, captureRegion } from "../reader/capture.ts";
import { loadDocument, paperOf, shortCitation } from "../reader/document.ts";
import { currentPageIndex, openFile, pageLabels, showSource } from "../reader/view.ts";
import { ChatController } from "./controller.ts";
import { removeMark } from "./remove-mark.ts";

const controllers = new WeakMap<object, ReaderController>();

/** The controller of a reader. It lives as long as the reader does. */
export function controllerFor(reader: any): ReaderController {
  let controller = controllers.get(reader);
  if (!controller) {
    controller = new ReaderController(reader);
    controllers.set(reader, controller);
  }
  return controller;
}

/** The chats about the documents that are open. */
export const readerControllers = (): ReaderController[] =>
  Zotero.Reader._readers.flatMap((reader: any) => controllers.get(reader) ?? []);

export class ReaderController extends ChatController {
  private reader: any;
  private attachment: any;
  private noteTask: NoteTask | null = null;
  private noteRun: Run | null = null;

  readonly actions: ChatActions = {
    ...this.commonActions(),
    dismissSelection: () => {},
    captureRegion: () =>
      this.attempt(async () => {
        if (!cancelCapture(this.reader)) await this.captureRegion();
      }),
    attachPage: () => this.attempt(() => this.attachPage(currentPageIndex(this.reader) ?? 0)),
    showSource: ({ source }) => this.attempt(() => source && this.show(source)),
    removeMark: (attachment) =>
      this.attempt(async () => {
        const place = placeOf(attachment);
        if (place) await this.removeMark(place);
      }),
    goToPage: (pageIndex, attachmentKey) => this.attempt(() => this.show({ attachmentKey, pageIndex })),
    saveAsNote: (ids, wish) => this.attempt(() => this.saveAsNote(ids, wish)),
    dismissNoteTask: () => {
      this.noteRun?.stop();
      this.noteRun = null;
      this.noteTask = null;
      this.changed();
    },
    openNote: () =>
      this.attempt(async () => {
        const note = this.conversation && noteOf(this.conversation);
        if (!note) throw new Error("This conversation has no note yet.");
        await openItem(note);
      }),
  };

  constructor(reader: any) {
    super();
    this.reader = reader;
    this.attachment = Zotero.Items.get(reader.itemID);
    void this.loadConversations();
  }

  /** Another one as soon as the user creates a parent item for the file. */
  protected get paper(): PaperRef {
    return paperOf(this.attachment);
  }

  protected get window(): any {
    return this.reader._window;
  }

  /** Next to the open paper. If it is in several collections, the one that is open in the library goes first. */
  protected get place(): Place {
    const item = this.attachment.topLevelItem ?? this.attachment;
    const collections: any[] = Zotero.Collections.get(item.getCollections());
    const open = openPlace(Zotero.getMainWindow()).collection;
    return placeFor(item.libraryID, collections.find(({ key }) => key === open) ?? collections[0]);
  }

  protected scene(): PaperScene {
    return {
      about: "paper",
      label: shortCitation(this.attachment),
      place: this.place,
      loadDocument: () => loadDocument(this.attachment),
      currentPage: currentPageIndex(this.reader),
    };
  }

  protected ownState() {
    return {
      about: "paper" as const,
      attachmentKey: this.attachment.key,
      pageLabels: pageLabels(this.reader),
      canAttachPage: this.attachment.isPDFAttachment(),
      canSaveNotes: this.attachment.isEditable(),
      noteTask: this.noteTask,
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

  /** Removes a mark from the document, and what the user asked there if they want that. */
  async removeMark(place: string): Promise<void> {
    await this.refreshList();
    await removeMark(this.window, this.conversations, place);
    await this.refreshList();
  }

  // Internals

  protected override addAttachment(attachment: Attachment): void {
    // A selection starts a new conversation. More of them can join it until the user asks.
    if (attachment.source && this.conversation && !this.hasSelection) this.startAfter(this.conversation);
    super.addAttachment(attachment);
    // The text is needed as soon as the user asks, so start reading it now.
    loadDocument(this.attachment).catch(logError);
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
      const { model, effort } = this.settings;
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
