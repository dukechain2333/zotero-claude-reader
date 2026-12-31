// The places in a document that questions are about.

import { toExchanges } from "./messages.ts";
import type { Attachment, Message, Place, SourceLocation, UserMessage } from "./types.ts";

/**
 * Identifies the place that a selection came from. Selections with the same
 * place share one mark in the document. Null for a pasted image, and for text
 * whose position is not known.
 */
export function placeOf(attachment: Attachment): string | null {
  const isPage = attachment.kind === "image" && attachment.origin === "page";
  return attachment.source ? placeIn(attachment.source, isPage) : null;
}

/** The same, but null if the user has removed the mark. */
export function markedPlace(attachment: Attachment): string | null {
  return attachment.source?.unmarked ? null : placeOf(attachment);
}

export function placeIn({ attachmentKey, pageIndex, position }: SourceLocation, isWholePage: boolean): string | null {
  if (isWholePage) return `${attachmentKey} page ${pageIndex}`;
  return position ? `${attachmentKey} ${JSON.stringify(position)}` : null;
}

/** The places that a conversation is about, each one once. */
export function placesIn(messages: Message[]): Place[] {
  const places = new Map<string, Place>();
  for (const message of messages) {
    if (message.role !== "user") continue;
    for (const attachment of message.attachments) {
      const { source } = attachment;
      // Without either of them, there is nowhere to go to.
      if (!source?.position && source?.pageIndex === undefined) continue;
      const place = placeOf(attachment) ?? attachment.id;
      if (!places.has(place)) places.set(place, { messageId: message.id, attachment });
    }
  }
  return [...places.values()];
}

/**
 * The questions behind the mark at a place. Questions without a selection of
 * their own belong to the one before them.
 */
export function questionsAt(messages: Message[], place: string): UserMessage[] {
  let isHere = false;
  return toExchanges(messages)
    .map(({ question }) => question)
    .filter(({ attachments }) => {
      if (attachments.some(({ source }) => source)) {
        isHere = attachments.some((attachment) => markedPlace(attachment) === place);
      }
      return isHere;
    });
}
