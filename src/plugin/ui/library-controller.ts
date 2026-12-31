// The chat about the library, next to it in Zotero's main window.

import type { ChatActions } from "../../shared/host.ts";
import { LIBRARY_KEY, type PaperRef } from "../../shared/types.ts";
import type { LibraryScene } from "../conversations/service.ts";
import type { Place } from "../conversations/tools.ts";
import { describeView, onViewChange, openPlace, selectedItems } from "../library/view.ts";
import { ChatController } from "./controller.ts";

/** By main window. */
const controllers = new Map<any, LibraryController>();

export function libraryControllerFor(window: any): LibraryController {
  let controller = controllers.get(window);
  if (!controller) {
    controller = new LibraryController(window);
    controllers.set(window, controller);
  }
  return controller;
}

export const libraryControllers = (): LibraryController[] => [...controllers.values()];

export function dropLibraryController(window: any): void {
  controllers.delete(window);
}

const NO_LABELS: string[] = [];
const nothing = () => {};

export class LibraryController extends ChatController {
  protected readonly window: any;
  /** What is selected in the library. */
  private items: PaperRef[] = [];
  /** The user does not want to ask about these items. */
  private isDismissed = false;

  readonly actions: ChatActions = {
    ...this.commonActions(),
    dismissSelection: () => {
      this.isDismissed = true;
      this.changed();
    },
    // The chat page does not offer these here, because they need a document.
    captureRegion: async () => {},
    attachPage: nothing,
    showSource: nothing,
    removeMark: nothing,
    goToPage: nothing,
    saveAsNote: nothing,
    dismissNoteTask: nothing,
    openNote: nothing,
  };

  constructor(window: any) {
    super();
    this.window = window;
    void this.loadConversations();
  }

  protected get paper(): PaperRef {
    const { libraryID, name } = Zotero.Libraries.userLibrary;
    return { libraryID, key: LIBRARY_KEY, title: name };
  }

  protected get place(): Place {
    return openPlace(this.window);
  }

  protected override get selection(): PaperRef[] {
    return this.isDismissed ? [] : this.items;
  }

  protected scene(): LibraryScene {
    return { about: "library", label: this.paper.title, place: this.place, view: describeView(this.window) };
  }

  protected ownState() {
    return {
      about: "library" as const,
      attachmentKey: "",
      pageLabels: NO_LABELS,
      canAttachPage: false,
      canSaveNotes: false,
      noteTask: null,
    };
  }

  protected override observe(): (() => void)[] {
    this.readSelection();
    const onChange = () => {
      this.readSelection();
      this.changed();
    };
    return [...super.observe(), onViewChange(this.window, onChange)];
  }

  private readSelection(): void {
    const items = selectedItems(this.window);
    const isSame =
      items.length === this.items.length && items.every(({ key }, index) => key === this.items[index]!.key);
    if (!isSame) this.isDismissed = false;
    this.items = items;
  }

  /** Prepares a new conversation about what is selected or open. */
  askAboutSelection(): void {
    this.isDismissed = false;
    this.readSelection();
    if (this.conversation) this.startAfter(this.conversation);
    this.changed();
  }
}
