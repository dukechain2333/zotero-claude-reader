import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildContent,
  buildReplay,
  buildSystemPrompt,
  type DocumentText,
  makeTitle,
  selectContext,
} from "../../src/plugin/conversations/prompt.ts";
import type { AssistantMessage, ImageAttachment, TextAttachment, UserMessage } from "../../src/shared/types.ts";

const paged = (count: number, page = "text"): DocumentText => ({
  attachmentKey: "PDF",
  title: "A Paper",
  details: "Title: A Paper",
  pages: Array.from({ length: count }, (_, index) => `${page} ${index + 1}`),
  text: "",
  file: "/data/text/PDF.txt",
});

const selection = (pageIndex: number, more: Partial<TextAttachment> = {}): TextAttachment => ({
  id: "t",
  kind: "text",
  text: "Selected words.",
  source: { attachmentKey: "PDF", pageIndex },
  ...more,
});

const image = (more: Partial<ImageAttachment> = {}): ImageAttachment => ({
  id: "i",
  kind: "image",
  origin: "region",
  width: 10,
  height: 10,
  source: { attachmentKey: "PDF", pageIndex: 2 },
  ...more,
});

const user = (text: string, attachments: UserMessage["attachments"] = []): UserMessage => ({
  id: "u",
  role: "user",
  text,
  attachments,
  createdAt: 0,
});

const answer = (text: string): AssistantMessage => ({
  id: "a",
  role: "assistant",
  blocks: [{ type: "tool", id: "1", name: "Read", detail: "", state: "done" }, { type: "text", text }],
  state: "done",
  createdAt: 0,
});

const pagesIn = (text: string | null) => [...(text ?? "").matchAll(/\[\[page (\d+)\]\]/g)].map((match) => Number(match[1]));

test("the full text is sent once", () => {
  const first = selectContext(paged(3), [], 0, "full", undefined);
  assert.deepEqual(pagesIn(first.text), [1, 2, 3]);
  assert.match(first.text!, /^Title: A Paper/);
  assert.deepEqual(first.sent, { full: true, pages: [] });
  assert.equal(selectContext(paged(3), [selection(1)], 2, "full", first.sent).text, null);
});

test("a long document is sent as the pages around the selection", () => {
  const long = paged(40, "x".repeat(5000));
  const first = selectContext(long, [selection(9)], 0, "full", undefined);
  assert.deepEqual(pagesIn(first.text), [9, 10, 11]);
  assert.match(first.text!, /only a part of the document.*\/data\/text\/PDF\.txt/s);

  const second = selectContext(long, [selection(10)], 0, "full", first.sent);
  assert.equal(second.text, `[[page 12]]\n${"x".repeat(5000)} 12`, "only the page that is new");
  assert.deepEqual(second.sent.pages, [8, 9, 10, 11]);
  assert.equal(selectContext(long, [selection(9)], 0, "full", second.sent).text, null);
});

test("without a selection, the page that is open counts", () => {
  assert.deepEqual(pagesIn(selectContext(paged(9), [], 4, "nearby", undefined).text), [4, 5, 6]);
  assert.deepEqual(pagesIn(selectContext(paged(9), [], 0, "nearby", undefined).text), [1, 2]);
});

test("selection mode only sends the details, once", () => {
  const first = selectContext(paged(9), [selection(4)], 4, "selection", undefined);
  assert.deepEqual(pagesIn(first.text), []);
  assert.match(first.text!, /^Title: A Paper/);
  assert.equal(selectContext(paged(9), [selection(5)], 5, "selection", first.sent).text, null);
});

test("documents without pages use the text around the selection", () => {
  const words = Array.from({ length: 40_000 }, (_, index) => `w${index}`).join(" ");
  const book: DocumentText = { ...paged(0), pages: null, text: words };
  const { text } = selectContext(book, [selection(0, { text: "w20000 w20001" })], undefined, "full", undefined);
  assert.match(text!, /w19999 w20000 w20001 w20002/);
  assert.ok(text!.length < 13_000);
});

test("a document without text says so", () => {
  const scan: DocumentText = { ...paged(1, ""), pages: [""], file: null };
  assert.match(selectContext(scan, [], 0, "full", undefined).text!, /no text layer/);
});

test("a question is sent as paper, selections, images and question", () => {
  const blocks = buildContent({
    documents: [{ title: "A Paper", text: "Whole text" }],
    attachments: [
      selection(1, { source: { attachmentKey: "PDF", pageIndex: 1, pageLabel: "318" }, comment: "Why?" }),
      image(),
      image({ id: "gone" }),
    ],
    images: new Map([["i", "AAAA"]]),
    question: "What is this?",
  });
  assert.deepEqual(blocks, [
    { type: "document", title: "A Paper", source: { type: "text", media_type: "text/plain", data: "Whole text" } },
    { type: "text", text: "> Selected words.\n> — p. 2, printed as 318\n\nMy note on this passage: Why?" },
    { type: "text", text: "Captured region (p. 3):" },
    { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
    { type: "text", text: "What is this?" },
  ]);
});

test("a selection without a question asks for an explanation", () => {
  const blocks = buildContent({ documents: [], attachments: [selection(0)], images: new Map(), question: " " });
  assert.deepEqual(blocks.at(-1), { type: "text", text: "Explain this." });
});

test("a lost session is repeated as text", () => {
  const replay = buildReplay([user("First?", [selection(0), image()]), answer("Yes."), user("Second?"), answer("No.")])!;
  const order = ["First?", "Yes.", "Second?", "No."].map((part) => replay.indexOf(part));
  assert.deepEqual(order, order.toSorted((a, b) => a - b));
  assert.match(replay, /> Selected words\./);
  assert.match(replay, /\[Captured region, p\. 3, no longer attached\]/);
  assert.equal(buildReplay([]), undefined);
});

test("a very long conversation keeps its newest messages", () => {
  const long = "x".repeat(25_000);
  const replay = buildReplay([user("oldest"), answer(long), user("middle"), answer(long), user("newest"), answer(long)])!;
  assert.ok(!replay.includes("oldest"));
  assert.ok(replay.includes("newest"));
  assert.ok(replay.length < 61_000);
});

test("titles come from the question, or from the selection behind a preset", () => {
  const presets = [{ label: "Explain", prompt: "Explain this in detail." }];
  assert.equal(makeTitle("Explain this in detail.", [selection(0)], presets), "Explain: “Selected words.”");
  assert.equal(makeTitle("Why?", [image()], presets), "Why?: image, p. 3");
  assert.equal(makeTitle("", [image({ origin: "page" })], presets), "Explain: page, p. 3");
  const question = "How does the bound in Theorem 2 depend on the dimension?";
  assert.equal(makeTitle(`${question}\nMore text`, [selection(0)], presets), question);
  assert.equal(makeTitle("y".repeat(200), [], presets).length, 70);
});

test("the user's instructions end the system prompt", () => {
  const settings = { quickPrompts: [{ label: "A", prompt: "Do A." }], interfaceLanguage: "German" };
  const prompt = buildSystemPrompt({ ...settings, instructions: " Use short sentences. " });
  assert.ok(prompt.endsWith("# The user's own instructions\nUse short sentences."));
  assert.match(prompt, /or in German if there are none\.\n- Do A\./);
  assert.ok(!buildSystemPrompt({ ...settings, instructions: "" }).includes("own instructions"));
});
