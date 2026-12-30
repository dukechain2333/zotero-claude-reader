// The chat page in an iframe.

import type { ChatPage } from "../../shared/host.ts";
import { CONTENT_URL } from "../env.ts";
import { controllerFor } from "./controller.ts";

const PAGE_URL = `${CONTENT_URL}chat.html`;

/** An iframe with the chat page. It shows the chat of one reader at a time. */
export class ChatFrame {
  private frame: any;
  private onClose: (() => void) | undefined;
  private reader: any = null;
  private page: ChatPage | null = null;
  private loaded = Promise.withResolvers<ChatPage>();

  constructor(frame: any, onClose?: () => void) {
    this.frame = frame;
    this.onClose = onClose;
    // In a privileged window, the load event of a page only reaches its frame
    // while it is being captured.
    frame.addEventListener(
      "load",
      (event: Event) => {
        if (event.target === frame.contentDocument) this.connect();
      },
      true,
    );
  }

  /** Shows the chat that belongs to a reader. */
  show(reader: any): void {
    if (this.reader === reader) return;
    this.reader = reader;
    if (this.page) this.page.mount(controllerFor(reader), this.onClose);
    // The page is only loaded once somebody wants to see it.
    else if (!this.frame.hasAttribute("src")) this.frame.setAttribute("src", PAGE_URL);
  }

  async focus(): Promise<void> {
    (await this.loaded.promise).focusComposer();
  }

  private connect(): void {
    const page: ChatPage | undefined = this.frame.contentWindow?.ClaudeReaderChat;
    // Still on the blank page that every frame starts with.
    if (!page) return;
    this.page = page;
    // Follow the font size that the user chose in Zotero.
    Zotero.UIProperties.registerRoot(this.frame.contentDocument.getElementById("root"));
    if (this.reader) page.mount(controllerFor(this.reader), this.onClose);
    this.loaded.resolve(page);
  }
}
