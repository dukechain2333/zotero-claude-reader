// Opens a conversation when the user clicks the link above an answer in its note.

import type { Conversation } from "../../shared/types.ts";
import { errorMessage, logError } from "../env.ts";
import { LINK_PREFIX, questionsIn } from "../notes/conversation-note.ts";
import { papersWithNote } from "../notes/library.ts";
import { listConversations } from "../notes/sync.ts";
import { paperOf } from "../reader/document.ts";
import { openFile } from "../reader/view.ts";
import { showChat } from "./panel.ts";
import { controllerFor } from "./reader-controller.ts";

const ADDRESS = LINK_PREFIX.slice(0, -1);

/** Zotero's handlers for addresses such as zotero://select. */
function handlers(): Record<string, unknown> {
  return Services.io.getProtocolHandler("zotero").wrappedJSObject._extensions;
}

export function registerNoteLinks(): void {
  const doAction = ({ spec }: { spec: string }) => {
    openLink(spec).catch((error) => {
      logError(error);
      Services.prompt.alert(Zotero.getMainWindow(), "Claude Reader", errorMessage(error));
    });
  };
  handlers()[ADDRESS] = { noContent: true, doAction, newChannel: doAction };
}

export function removeNoteLinks(): void {
  delete handlers()[ADDRESS];
}

async function openLink(url: string): Promise<void> {
  const [target] = questionsIn(url);
  if (!target) return;
  const { conversationId, questionId } = target;
  for (const item of await papersWithNote(`${LINK_PREFIX}${conversationId}/`)) {
    const conversations = await listConversations(paperOf(item));
    const conversation = conversations.find(({ id }) => id === conversationId);
    if (!conversation) continue;
    const { file, location } = await placeOf(item, conversation, questionId);
    const reader = await openFile(file.id, location);
    await controllerFor(reader).openAt(conversationId, questionId);
    await showChat(reader);
    return;
  }
  throw new Error("This conversation is no longer in your library.");
}

/** The file that a question was about, and where the user asked it. */
async function placeOf(
  item: any,
  { messages }: Conversation,
  questionId: string,
): Promise<{ file: any; location?: object }> {
  const index = messages.findIndex(({ id }) => id === questionId);
  const [question, answer] = [messages[index], messages[index + 1]];
  const source = question?.role === "user" && question.attachments.find((attachment) => attachment.source)?.source;
  const key = source ? source.attachmentKey : answer?.role === "assistant" && answer.attachmentKey;
  const file = key && Zotero.Items.getByLibraryAndKey(item.libraryID, key);
  if (file) {
    const { position, pageIndex } = source || {};
    return { file, location: position ? { position } : pageIndex === undefined ? undefined : { pageIndex } };
  }
  const best = item.isRegularItem() ? await item.getBestAttachment() : item;
  if (!best) throw new Error("The file that this conversation is about is no longer in your library.");
  return { file: best };
}
