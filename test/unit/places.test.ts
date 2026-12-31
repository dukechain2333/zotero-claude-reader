import assert from "node:assert/strict";
import { test } from "node:test";
import { withoutRemoved } from "../../src/plugin/conversations/removals.ts";
import { placeOf, placesIn, questionsAt } from "../../src/shared/places.ts";
import type { Attachment, Message, SourceLocation } from "../../src/shared/types.ts";

const source = (pageIndex: number, more: Partial<SourceLocation> = {}): SourceLocation => ({
  attachmentKey: "PDF1",
  pageIndex,
  position: { pageIndex, rects: [[10, 10, 50, 20]] },
  ...more,
});
const text = (id: string, at: SourceLocation): Attachment => ({ id, kind: "text", text: `Words ${id}`, source: at });
const image = (id: string, origin: "region" | "page" | "pasted", at?: SourceLocation): Attachment => ({
  id,
  kind: "image",
  origin,
  width: 1,
  height: 1,
  ...(at ? { source: at } : {}),
});
/** A question with its answer. */
const asked = (id: string, ...attachments: Attachment[]): Message[] => [
  { id, role: "user", text: `Question ${id}`, attachments, createdAt: 1 },
  { id: `${id}-a`, role: "assistant", blocks: [], state: "done", createdAt: 1 },
];
const ids = (messages: { id: string }[]) => messages.map(({ id }) => id);

const [first, second] = [text("a", source(0)), text("b", source(4))];
const page = image("page", "page", { attachmentKey: "PDF1", pageIndex: 7 });

test("a conversation lists each of its places once", () => {
  const inWebPage = text("web", { attachmentKey: "WEB1", position: { type: "CssSelector", value: "p" } });
  const nowhere = text("nowhere", { attachmentKey: "WEB1" });
  const again = text("again", source(0));
  const removed = text("removed", source(9, { unmarked: true }));
  const messages = [
    ...asked("q1", first, image("pasted", "pasted"), page),
    ...asked("q2"),
    ...asked("q3", again, second, inWebPage, nowhere, removed),
  ];
  assert.deepEqual(
    placesIn(messages).map(({ messageId, attachment }) => [messageId, attachment.id]),
    [["q1", "a"], ["q1", "page"], ["q3", "b"], ["q3", "web"], ["q3", "removed"]],
  );
});

test("questions without a selection belong to the place before them", () => {
  const messages = [
    ...asked("q0"),
    ...asked("q1", first),
    ...asked("q2", image("pasted", "pasted")),
    ...asked("q3", second),
    ...asked("q4"),
    ...asked("q5", page, first),
  ];
  assert.deepEqual(ids(questionsAt(messages, placeOf(first)!)), ["q1", "q2", "q5"]);
  assert.deepEqual(ids(questionsAt(messages, placeOf(second)!)), ["q3", "q4"]);
  assert.deepEqual(ids(questionsAt(messages, placeOf(page)!)), ["q5"]);
});

test("a question that has lost its mark is not behind a newer one in the same place", () => {
  const messages = [...asked("q1", text("a", source(0, { unmarked: true }))), ...asked("q2"), ...asked("q3", first)];
  assert.deepEqual(ids(questionsAt(messages, placeOf(first)!)), ["q3"]);
});

test("removing a question takes its answer along", () => {
  const messages = [...asked("q1", first), ...asked("q2"), ...asked("q3", second)];
  const removed = withoutRemoved(messages, { questions: ["q1", "unknown"], marks: [] });
  assert.deepEqual(ids(removed), ["q2", "q2-a", "q3", "q3-a"]);
  assert.equal(withoutRemoved(messages, { questions: ["unknown"], marks: [] }), messages);
});

test("removing a mark keeps the question and where it was asked", () => {
  const messages = [...asked("q1", first, second), ...asked("q2", first)];
  const removals = { questions: [], marks: [{ questionId: "q1", place: placeOf(first)! }] };
  const removed = withoutRemoved(messages, removals);
  const sources = removed.flatMap((message) => (message.role === "user" ? message.attachments : [])).map(({ source }) => source);
  assert.deepEqual(sources, [source(0, { unmarked: true }), source(4), source(0)]);
  assert.equal(first.source!.unmarked, undefined, "the original has not changed");
  assert.equal(withoutRemoved(removed, removals), removed, "nothing left to do");
});
