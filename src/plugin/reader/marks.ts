// Finds the places in a document that the user asked Claude about, and how to
// draw them. Pure functions, covered by unit tests. mark-layer.ts does the drawing.

import { markedPlace } from "../../shared/places.ts";
import type { Conversation, UserMessage } from "../../shared/types.ts";

export interface Mark {
  /** Selected text, a captured figure or formula, or a whole page. */
  kind: "text" | "region" | "page";
  conversationId: string;
  /** The question that was asked here. */
  messageId: string;
  question: string;
  /** The same for all questions about this place. */
  place: string;
  /** Position in the reader's own format. Null for a whole page. */
  position: any;
  pageIndex?: number;
}

/** Left, top, right and bottom, with the origin at the top left. */
export type Box = [number, number, number, number];

/** The marks for one file, oldest first. A place with several questions leads to the newest one. */
export function marksOf(conversations: Conversation[], attachmentKey: string): Mark[] {
  const questions = conversations
    .flatMap(({ id, messages }) =>
      messages
        .filter((message): message is UserMessage => message.role === "user")
        .map((message) => ({ conversationId: id, message })),
    )
    .sort((a, b) => a.message.createdAt - b.message.createdAt);

  const marks = new Map<string, Mark>();
  for (const { conversationId, message } of questions) {
    for (const attachment of message.attachments) {
      const { source } = attachment;
      const place = markedPlace(attachment);
      if (!place || source?.attachmentKey !== attachmentKey) continue;
      const kind = attachment.kind === "text" ? "text" : attachment.origin === "page" ? "page" : "region";
      // Move it to the end, so that it is drawn on top.
      marks.delete(place);
      marks.set(place, {
        kind,
        conversationId,
        messageId: message.id,
        question: message.text || "Explain this.",
        place,
        position: kind === "page" ? null : source.position,
        ...(source.pageIndex === undefined ? {} : { pageIndex: source.pageIndex }),
      });
    }
  }
  return [...marks.values()];
}

const height = (box: Box) => box[3] - box[1];

const union = (a: Box, b: Box): Box => [
  Math.min(a[0], b[0]),
  Math.min(a[1], b[1]),
  Math.max(a[2], b[2]),
  Math.max(a[3], b[3]),
];

function onSameLine(a: Box, b: Box): boolean {
  const shared = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  return shared > 0.6 * Math.min(height(a), height(b));
}

/** Joins pieces of text that follow each other on a line. */
export function toLines(boxes: Box[]): Box[] {
  const lines: Box[] = [];
  for (const box of boxes) {
    const last = lines.at(-1);
    const gap = last ? Math.max(box[0] - last[2], last[0] - box[2]) : Infinity;
    if (last && onSameLine(last, box) && gap < height(box)) lines[lines.length - 1] = union(last, box);
    else lines.push(box);
  }
  return lines;
}

/** Joins the lines of a selection into one box, or several when it goes on in another column. */
export function toBlocks(boxes: Box[]): Box[] {
  const blocks: Box[] = [];
  let previous: Box | undefined;
  for (const box of boxes) {
    const block = blocks.at(-1);
    const isNextLine =
      block !== undefined &&
      previous !== undefined &&
      box[1] > previous[1] &&
      box[1] - previous[3] < 2 * height(box) &&
      box[0] < block[2] &&
      box[2] > block[0];
    if (block && previous && (isNextLine || onSameLine(previous, box))) blocks[blocks.length - 1] = union(block, box);
    else blocks.push(box);
    previous = box;
  }
  return blocks;
}
