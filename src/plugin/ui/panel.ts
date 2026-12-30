// The chat next to a document that is open in a tab: a column of its own at the
// edge of Zotero's main window, and a button in the tab bar that opens it.

import { PLUGIN_ID } from "../env.ts";
import { prefs } from "../prefs.ts";
import { ChatFrame } from "./chat-frame.ts";
import { closeChatWindows, showChatWindow } from "./chat-window.ts";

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
    this.button.addEventListener("command", () => (prefs.panelOpen ? this.close() : void this.open()));
    document.getElementById("zotero-tabs-toolbar").append(this.button);

    this.chat = new ChatFrame(this.frame, () => this.close());
    this.update();
  }

  /** Shows the chat of the selected tab, if it has one. */
  update(): void {
    const { Zotero_Tabs } = this.window;
    // The type is "reader-loading" while a tab from the last session opens.
    const hasDocument = Zotero_Tabs.selectedType.startsWith("reader");
    const visible = hasDocument && prefs.panelOpen;
    const reader = Zotero.Reader.getByTabID(Zotero_Tabs.selectedID);

    this.column.hidden = !visible;
    this.frame.style.visibility = reader ? "" : "hidden";
    if (visible && reader) this.chat.show(reader);

    this.button.disabled = !hasDocument;
    this.button.toggleAttribute("selected", visible);
    const label = hasDocument ? (visible ? "Close Claude" : "Ask Claude") : "Open a document to ask Claude about it";
    this.button.setAttribute("tooltiptext", label);
    this.button.setAttribute("aria-label", label);
  }

  async open(): Promise<void> {
    prefs.setPanelOpen(true);
    this.update();
    await this.chat.focus();
  }

  private close(): void {
    prefs.setPanelOpen(false);
    this.update();
    Zotero.Reader.getByTabID(this.window.Zotero_Tabs.selectedID)?.focus();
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
