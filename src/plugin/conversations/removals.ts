// What the user takes out of a conversation: marks in the document, or whole
// questions. Pure functions, covered by unit tests.

import { markedPlace } from "../../shared/places.ts";
import type { Attachment, Message, UserMessage } from "../../shared/types.ts";

export interface Removals {
  /** Ids of questions. Their answers go with them. */
  questions: string[];
  /** Selections that lose their mark in the document, but stay in their question. */
  marks: { questionId: string; place: string }[];
}

/** Leaves out what was removed. Returns the same list if none of it is in there. */
export function withoutRemoved(messages: Message[], { questions, marks }: Removals): Message[] {
  const result: Message[] = [];
  let isGone = false;
  for (const message of messages) {
    // An answer goes with the question before it.
    if (message.role === "user") isGone = questions.includes(message.id);
    if (!isGone) result.push(message.role === "user" ? withoutMarks(message, marks) : message);
  }
  const isSame = result.length === messages.length && result.every((message, index) => message === messages[index]);
  return isSame ? messages : result;
}

function withoutMarks(message: UserMessage, marks: Removals["marks"]): UserMessage {
  const places = marks.filter(({ questionId }) => questionId === message.id).map(({ place }) => place);
  const isMeant = (attachment: Attachment) => places.includes(markedPlace(attachment) ?? "");
  if (!message.attachments.some(isMeant)) return message;
  const attachments = message.attachments.map((attachment) =>
    isMeant(attachment) ? ({ ...attachment, source: { ...attachment.source, unmarked: true } } as Attachment) : attachment,
  );
  return { ...message, attachments };
}
