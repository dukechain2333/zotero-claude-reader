import assert from "node:assert/strict";
import { test } from "node:test";
import { type Box, marksOf, toBlocks, toLines } from "../../src/plugin/reader/marks.ts";
import type { Attachment, Conversation, Message } from "../../src/shared/types.ts";

let time = 0;
const question = (id: string, attachments: Attachment[], text = "Why?"): Message => ({
  id,
  role: "user",
  text,
  attachments,
  createdAt: ++time,
});
const conversation = (id: string, messages: Message[]) => ({ id, messages }) as Conversation;
const position = { pageIndex: 2, rects: [[10, 10, 50, 20]] };
const text: Attachment = {
  id: "a",
  kind: "text",
  text: "Some words",
  source: { attachmentKey: "PDF1", pageIndex: 2, position },
};
const image = (origin: "region" | "page" | "pasted", source?: Attachment["source"]): Attachment => ({
  id: origin,
  kind: "image",
  origin,
  width: 1,
  height: 1,
  ...(source ? { source } : {}),
});

test("marks for text, regions and pages, but not for pasted images or other files", () => {
  const region = image("region", { attachmentKey: "PDF1", pageIndex: 0, position: { pageIndex: 0, rects: [] } });
  const page = image("page", { attachmentKey: "PDF1", pageIndex: 4 });
  const other: Attachment = { ...text, source: { ...text.source, attachmentKey: "PDF2" } };
  const marks = marksOf([conversation("c", [question("q", [text, region, page, image("pasted"), other])])], "PDF1");
  assert.deepEqual(
    marks.map(({ kind, pageIndex, position }) => [kind, pageIndex, position !== null]),
    [["text", 2, true], ["region", 0, true], ["page", 4, false]],
  );
});

test("a place with several questions leads to the newest one", () => {
  const older = conversation("old", [question("q1", [text])]);
  const newer = conversation("new", [question("q2", [text], "Why not?")]);
  for (const conversations of [[older, newer], [newer, older]]) {
    const marks = marksOf(conversations, "PDF1");
    assert.equal(marks.length, 1);
    assert.deepEqual([marks[0]!.conversationId, marks[0]!.messageId, marks[0]!.question], ["new", "q2", "Why not?"]);
  }
});

test("a mark that the user has removed is not drawn", () => {
  const removed: Attachment = { ...text, source: { ...text.source, unmarked: true } };
  assert.deepEqual(marksOf([conversation("c", [question("q", [removed])])], "PDF1"), []);
  const marks = marksOf([conversation("c", [question("q1", [removed])]), conversation("d", [question("q2", [text])])], "PDF1");
  assert.deepEqual(marks.map(({ messageId }) => messageId), ["q2"], "a new question marks the place again");
});

test("pieces of a line are joined, lines are not", () => {
  const boxes: Box[] = [[0, 0, 40, 10], [41, 1, 60, 9], [0, 14, 50, 24]];
  assert.deepEqual(toLines(boxes), [[0, 0, 60, 10], [0, 14, 50, 24]]);
});

test("a selection that goes on in the next column gets two boxes", () => {
  const boxes: Box[] = [[30, 100, 90, 110], [0, 114, 90, 124], [100, 10, 190, 20], [100, 24, 150, 34]];
  assert.deepEqual(toBlocks(boxes), [[0, 100, 90, 124], [100, 10, 190, 34]]);
});
