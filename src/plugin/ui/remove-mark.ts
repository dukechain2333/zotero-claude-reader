// Removes a mark from the document. The user decides whether what they asked
// there goes as well.

import { inQuotes } from "../../shared/format.ts";
import { questionsAt } from "../../shared/places.ts";
import type { Conversation, UserMessage } from "../../shared/types.ts";
import { DEFAULT_QUESTION, shorten } from "../conversations/prompt.ts";
import { deleteQuestions, isRunning } from "../conversations/service.ts";
import { noteOf, removeConversation, removeFrom } from "../notes/sync.ts";
import { choose, confirm } from "./dialogs.ts";

/** A dialog has no scroll bar. */
const MAX_LISTED = 8;

/** What the user asked at the mark, in one of the conversations. */
interface Found {
  conversation: Conversation;
  questions: UserMessage[];
  /** The conversation is about nothing else. */
  isWhole: boolean;
}

export async function removeMark(window: any, conversations: Conversation[], place: string): Promise<void> {
  const found = conversations.flatMap((conversation): Found[] => {
    const questions = questionsAt(conversation.messages, place);
    const { length } = conversation.messages.filter(({ role }) => role === "user");
    return questions.length ? [{ conversation, questions, isWhole: questions.length === length }] : [];
  });
  const choice = found.length ? askUser(window, found) : null;
  if (!choice) return;
  for (const { conversation, questions, isWhole } of found) {
    const ids = questions.map(({ id }) => id);
    if (choice === "mark") {
      await removeFrom(conversation, { questions: [], marks: ids.map((questionId) => ({ questionId, place })) });
    } else if (isWhole) {
      await removeConversation(conversation);
    } else {
      await deleteQuestions(conversation, ids);
    }
  }
}

function askUser(window: any, found: Found[]): "mark" | "everything" | null {
  const title = "Remove this mark from the document?";
  const wholes = found.filter(({ isWhole }) => isWhole);
  const items = found.flatMap(describe);
  const isOneConversation = items.length === 1 && wholes.length === 1;
  const subject = isOneConversation ? `The conversation ${inQuotes(wholes[0]!.conversation.title)}` : "What you asked here";
  if (found.some(({ conversation }) => isRunning(conversation.id))) {
    const text = `${subject} stays. To delete it too, wait until Claude has answered.`;
    return confirm(window, title, text, "Remove Mark") ? "mark" : null;
  }

  const listed = items.length > MAX_LISTED ? [...items.slice(0, MAX_LISTED - 1), `and ${items.length - MAX_LISTED + 1} more`] : items;
  const text = [`${subject} stays, unless you delete it too${isOneConversation ? "." : `:\n${listed.map((item) => `• ${item}`).join("\n")}`}`];
  if (wholes.length < found.length) {
    text.push("A deleted question is also gone from the Zotero note, and from your other devices. This cannot be undone.");
  }
  if (wholes.length) {
    text.push(
      wholes.every(({ conversation }) => noteOf(conversation))
        ? "A deleted conversation goes to Zotero's trash together with its note, also on your other devices."
        : "A conversation without a Zotero note cannot be restored.",
    );
  }
  const action = isOneConversation ? "Delete Conversation Too" : items.length === 1 ? "Delete Question Too" : "Delete These Too";
  const choice = choose(window, title, text.join("\n\n"), "Remove Mark Only", action);
  return choice && (choice === 1 ? "mark" : "everything");
}

function describe({ conversation, questions, isWhole }: Found): string[] {
  if (isWhole) return [`the conversation ${inQuotes(conversation.title)}`];
  return questions.map(({ text }) => inQuotes(shorten(text.replace(/\s+/g, " ") || DEFAULT_QUESTION, 90)));
}
