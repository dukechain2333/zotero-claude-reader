// The chat in Zotero's main window: a column of its own at the edge of the window,
// next to a document or to the library, and a button in the tab bar that opens it.

import { PLUGIN_ID } from "../env.ts";
import { prefs } from "../prefs.ts";
import { ChatFrame } from "./chat-frame.ts";
import { closeChatWindows, showChatWindow } from "./chat-window.ts";
import { dropLibraryController, libraryControllerFor } from "./library-controller.ts";
import { controllerFor } from "./reader-controller.ts";

const HTML = "http://www.w3.org/1999/xhtml";
const STYLES_URL = "chrome://claude-reader/content/panel.css";

/** By main window. */
const panels = new Map<any, Panel>();
let tabObserver: string | null = null;

class Panel {
  private window: any;
  private styles: any;
  private column: any;
  private frame: any;
  private button: any;
  private chat: ChatFrame;

  constructor(window: any) {
    this.window = window;
    const { document } = window;

    this.styles = document.createElementNS(HTML, "link");
    this.styles.rel = "stylesheet";
    this.styles.href = STYLES_URL;
    document.documentElement.append(this.styles);

    const resizer = document.createElementNS(HTML, "div");
    resizer.className = "claude-reader-resizer";
    resizer.addEventListener("pointerdown", (event: PointerEvent) => this.startResizing(event, resizer));
    this.frame = document.createElementNS(HTML, "iframe");
    this.column = document.createElementNS(HTML, "div");
    this.column.id = "claude-reader-panel";
    this.column.hidden = true;
    this.column.style.width = `${prefs.panelWidth}px`;
    this.column.append(this.frame, resizer);
    document.getElementById("browser").append(this.column);

    this.button = document.createXULElement("toolbarbutton");
    this.button.id = "claude-reader-button";
    this.button.className = "zotero-tb-button";
    this.button.setAttribute("tabindex", "-1");
    this.button.addEventListener("command", () => (this.isOpen ? this.close() : void this.open()));
    document.getElementById("zotero-tabs-toolbar").append(this.button);

    this.chat = new ChatFrame(this.frame, () => this.close());
    this.update();
  }

  /** What the selected tab shows. Null if there is no chat about it. */
  private get about(): "paper" | "library" | null {
    const type: string = this.window.Zotero_Tabs.selectedType;
    // The type is "reader-loading" while a tab from the last session opens.
    return type === "library" ? "library" : type.startsWith("reader") ? "paper" : null;
  }

  private get isOpen(): boolean {
    return this.about !== null && prefs.isPanelOpen(this.about);
  }

  /** Shows the chat of the selected tab, if it has one. */
  update(): void {
    const { about, isOpen, window } = this;
    const reader = Zotero.Reader.getByTabID(window.Zotero_Tabs.selectedID);
    this.column.hidden = !isOpen;
    this.frame.style.visibility = about === "library" || reader ? "" : "hidden";
    if (isOpen && about === "library") this.chat.show(libraryControllerFor(window));
    else if (isOpen && reader) this.chat.show(controllerFor(reader));

    this.button.disabled = !about;
    this.button.toggleAttribute("selected", isOpen);
    const label = !about
      ? "Open a document or your library to ask Claude about it"
      : isOpen
        ? "Close Claude"
        : about === "library"
          ? "Ask Claude About Your Library"
          : "Ask Claude";
    this.button.setAttribute("tooltiptext", label);
    this.button.setAttribute("aria-label", label);
  }

  async open(): Promise<void> {
    if (!this.about) return;
    prefs.setPanelOpen(this.about, true);
    this.update();
    await this.chat.focus();
  }

  private close(): void {
    if (this.about) prefs.setPanelOpen(this.about, false);
    this.update();
    const { Zotero_Tabs, ZoteroPane } = this.window;
    if (this.about === "paper") return Zotero.Reader.getByTabID(Zotero_Tabs.selectedID)?.focus();
    // The list of items would select one if there is no selection.
    const { itemsView, collectionsView } = ZoteroPane;
    (itemsView?.selection.count ? itemsView : collectionsView)?.focus();
  }

  private startResizing(event: PointerEvent, resizer: any): void {
    if (event.button !== 0) return;
    const { style } = this.column;
    const startX = event.clientX;
    const startWidth: number = this.column.offsetWidth;
    const direction = Zotero.rtl ? 1 : -1;
    const resize = ({ clientX }: PointerEvent) => {
      style.width = `${startWidth + (clientX - startX) * direction}px`;
    };
    // Without a capture, the documents next to the edge would swallow the events.
    resizer.setPointerCapture(event.pointerId);
    resizer.addEventListener("pointermove", resize);
    resizer.addEventListener(
      "lostpointercapture",
      () => {
        resizer.removeEventListener("pointermove", resize);
        // The style sheet has the last word on how narrow and how wide it can be.
        const width: number = this.column.offsetWidth;
        style.width = `${width}px`;
        prefs.setPanelWidth(width);
      },
      { once: true },
    );
  }

  remove(): void {
    for (const element of [this.styles, this.column, this.button]) element.remove();
  }
}

export function addPanel(window: any): void {
  tabObserver ??= Zotero.Notifier.registerObserver({ notify: updatePanels }, ["tab"], PLUGIN_ID);
  if (!panels.has(window)) panels.set(window, new Panel(window));
}

export function removePanel(window: any): void {
  panels.get(window)?.remove();
  panels.delete(window);
  dropLibraryController(window);
}

export function removePanels(): void {
  if (tabObserver) Zotero.Notifier.unregisterObserver(tabObserver);
  tabObserver = null;
  for (const window of panels.keys()) removePanel(window);
  closeChatWindows();
}

function updatePanels(): void {
  for (const panel of panels.values()) panel.update();
}

/** Brings the chat for a reader into view and puts the cursor in it. */
export async function showChat(reader: any): Promise<void> {
  if (reader.tabID) await panels.get(reader._window)?.open();
  else await showChatWindow(reader);
}

/** Prepares a question about what is selected in the library, and puts the cursor in the chat. */
export async function askAboutLibrary(window: any): Promise<void> {
  libraryControllerFor(window).askAboutSelection();
  await panels.get(window)?.open();
}
