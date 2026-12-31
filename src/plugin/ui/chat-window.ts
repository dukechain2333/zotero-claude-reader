// The chat for a document that is open in a separate reader window.

import { CONTENT_URL } from "../env.ts";
import { ChatFrame } from "./chat-frame.ts";
import { controllerFor } from "./reader-controller.ts";

const WINDOW_URL = `${CONTENT_URL}chat-window.xhtml`;

/** Open chat windows by the reader they belong to. */
const windows = new Map<any, { window: any; chat: ChatFrame }>();

export async function showChatWindow(reader: any): Promise<void> {
  let entry = windows.get(reader);
  if (!entry || entry.window.closed) {
    const window = reader._window.openDialog(WINDOW_URL, "", "chrome,resizable,dialog=no,width=460,height=760");
    await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }));
    const chat = new ChatFrame(window.document.getElementById("chat"));
    chat.show(controllerFor(reader));
    entry = { window, chat };
    windows.set(reader, entry);
    window.addEventListener("unload", () => windows.delete(reader));
    // A chat without its document makes no sense, so close them together.
    reader._window.addEventListener("unload", () => window.close(), { once: true });
  }
  entry.window.focus();
  await entry.chat.focus();
}

export function closeChatWindows(): void {
  for (const { window } of windows.values()) window.close();
}
