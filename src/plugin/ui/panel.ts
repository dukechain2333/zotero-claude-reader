// Shows the chat page: as a section of the item pane next to the reader, or in a
// window of its own for documents that are open in a separate reader window.

import type { ChatPage } from "../../shared/host.ts";
import { CONTENT_URL, log, PLUGIN_ID } from "../env.ts";
import { type ChatController, controllerFor } from "./controller.ts";

const PAGE_URL = `${CONTENT_URL}chat.html`;
const WINDOW_URL = `${CONTENT_URL}chat-window.xhtml`;

let paneID: string | null = null;
const frames = new WeakMap<object, ChatFrame>();
const windows = new Map<any, any>();

/** An iframe with the chat page, connected to the controller of a reader. */
class ChatFrame {
  readonly ready: Promise<ChatPage>;
  private frame: any;
  private reader: any;
  private page: ChatPage | null = null;
  private setReady!: (page: ChatPage) => void;

  constructor(frame: any, reader: any) {
    this.frame = frame;
    this.reader = reader;
    this.ready = new Promise((resolve) => {
      this.setReady = resolve;
    });
    // The page loads again whenever Zotero moves the frame, for example when the
    // user reorders the sections. In a privileged window its load event only
    // reaches the frame while it is being captured.
    frame.addEventListener(
      "load",
      (event: Event) => {
        if (event.target === frame.contentDocument) this.connect();
      },
      true,
    );
    this.connect();
  }

  private connect(): void {
    const page: ChatPage | undefined = this.frame.contentWindow?.ClaudeReaderChat;
    // Still on the blank page that every frame starts with.
    if (!page) return;
    this.page = page;
    // Follow the font size that the user chose in Zotero.
    Zotero.UIProperties.registerRoot(this.frame.contentDocument.getElementById("root"));
    page.mount(controllerFor(this.reader));
    this.setReady(page);
  }

  async focus(): Promise<void> {
    await this.ready;
    this.page!.focusComposer();
  }
}

export function registerSection(): void {
  const id = Zotero.ItemPaneManager.registerSection({
    paneID: "chat",
    pluginID: PLUGIN_ID,
    header: { l10nID: "claude-reader-section-header", icon: `${CONTENT_URL}icons/chat-16.svg` },
    sidenav: { l10nID: "claude-reader-section-sidenav", icon: `${CONTENT_URL}icons/chat-20.svg` },
    onItemChange: ({ tabType, setEnabled }: any) => setEnabled(tabType === "reader"),
    onRender: ({ body }: any) => mountSection(body),
  });
  if (!id) throw new Error("Zotero did not accept the chat section");
  paneID = id;
}

export function unregisterSection(): void {
  if (paneID) Zotero.ItemPaneManager.unregisterSection(paneID);
  paneID = null;
  for (const window of windows.values()) window.close();
}

function mountSection(body: any): void {
  if (frames.has(body)) return;
  const reader = Zotero.Reader.getByTabID(body.closest("item-details")?.tabID);
  if (!reader) return;
  const document = body.ownerDocument;
  const frame = document.createElementNS("http://www.w3.org/1999/xhtml", "iframe");
  frame.setAttribute("src", PAGE_URL);
  Object.assign(frame.style, { border: "0", width: "100%", height: "100%", display: "block" });
  fillPane(body);
  body.replaceChildren(frame);
  frames.set(body, new ChatFrame(frame, reader));
}

/** Makes the section exactly as tall as the visible part of the item pane. */
function fillPane(body: any): void {
  const pane = body.closest(".zotero-view-item");
  const section = body.closest("collapsible-section");
  const resize = () => {
    if (!pane.clientHeight) return;
    const style = body.ownerGlobal.getComputedStyle(section);
    const chrome =
      section.querySelector(".head").offsetHeight +
      parseFloat(style.paddingTop) +
      parseFloat(style.paddingBottom) +
      parseFloat(style.rowGap || "0") +
      parseFloat(style.borderBottomWidth);
    body.style.height = `${Math.max(240, pane.clientHeight - chrome)}px`;
  };
  Object.assign(body.style, { maxHeight: "none", overflow: "hidden", padding: "0" });
  new body.ownerGlobal.ResizeObserver(resize).observe(pane);
  resize();
}

/** Brings the chat for a reader into view and puts the cursor in it. */
export async function showChat(reader: any): Promise<ChatController> {
  const controller = controllerFor(reader);
  if (!reader.tabID) {
    await showWindow(reader);
    return controller;
  }
  const { ZoteroContextPane, document } = reader._window;
  if (ZoteroContextPane.context.mode !== "item") ZoteroContextPane.context.mode = "item";
  if (ZoteroContextPane.collapsed) ZoteroContextPane.collapsed = false;
  const details = document.getElementById(`${reader.tabID}-context`);
  const section = details?.querySelector(`collapsible-section[data-pane="${CSS.escape(paneID!)}"]`);
  if (!section) {
    log("The chat section is not available in this tab");
    return controller;
  }
  section.open = true;
  await details.scrollToPane(paneID, "instant");
  const body = section.querySelector('[data-type="body"]');
  mountSection(body);
  await frames.get(body)?.focus();
  return controller;
}

async function showWindow(reader: any): Promise<void> {
  let window = windows.get(reader);
  if (!window || window.closed) {
    window = reader._window.openDialog(WINDOW_URL, "", "chrome,resizable,dialog=no,width=460,height=760");
    windows.set(reader, window);
    await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }));
    frames.set(window, new ChatFrame(window.document.getElementById("chat"), reader));
    window.addEventListener("unload", () => windows.delete(reader));
    // A chat without its document makes no sense, so close them together.
    reader._window.addEventListener("unload", () => window.close(), { once: true });
  }
  window.focus();
  await frames.get(window)?.focus();
}
