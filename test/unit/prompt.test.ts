import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildContent,
  buildReplay,
  buildSummary,
  buildSystemPrompt,
  type DocumentText,
  makeTitle,
  selectContext,
  splitTitle,
  summaryImages,
} from "../../src/plugin/conversations/prompt.ts";
import { LIBRARY_PROMPTS, SELECTION_PROMPTS } from "../../src/shared/quick-prompts.ts";
import type {
  AssistantMessage,
  Conversation,
  ImageAttachment,
  Message,
  TextAttachment,
  UserMessage,
} from "../../src/shared/types.ts";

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

const items = (titles: string[]) => titles.map((title) => ({ libraryID: 1, key: title, title }));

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
    images: new Map([["i", { type: "image/png", base64: "AAAA" }]]),
    question: "What is this?",
    replay: [],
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
  const blocks = buildContent({
    documents: [],
    attachments: [selection(0)],
    images: new Map(),
    question: " ",
    replay: [],
  });
  assert.deepEqual(blocks.at(-1), { type: "text", text: "Explain this." });
});

test("a lost session is repeated with its last images", () => {
  const messages = [user("First?", [selection(0), image({ id: "old" }), image()]), answer("Yes."), user("Second?"), answer("No.")];
  const [text, ...rest] = buildReplay(messages, new Map([["i", { type: "image/jpeg", base64: "AAAA" }]]));
  const replay = text!["text"] as string;
  const order = ["First?", "Yes.", "Second?", "No."].map((part) => replay.indexOf(part));
  assert.deepEqual(order, order.toSorted((a, b) => a - b));
  assert.match(replay, /> Selected words\./);
  assert.match(replay, /\[Captured region \(p\. 3\), no longer attached\]\n\[Captured region \(p\. 3\), repeated below\]/);
  assert.deepEqual(rest.slice(-2), [
    { type: "text", text: "Captured region (p. 3):" },
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAAA" } },
  ]);
  assert.deepEqual(buildReplay([], new Map()), []);
});

test("a very long conversation keeps its newest messages", () => {
  const long = "x".repeat(25_000);
  const messages = [user("oldest"), answer(long), user("middle"), answer(long), user("newest"), answer(long)];
  const replay = buildReplay(messages, new Map())[0]!["text"] as string;
  assert.ok(!replay.includes("oldest"));
  assert.ok(replay.includes("newest"));
  assert.ok(replay.length < 61_000);
});

test("what Claude has saved is repeated by its title", () => {
  const saved: AssistantMessage = {
    ...answer("Done."),
    blocks: [
      { type: "text", text: "Here:" },
      { type: "tool", id: "1", name: "x", detail: "", state: "done", item: { key: "K", kind: "note", title: "Risk" } },
    ],
  };
  const [block] = buildReplay([user("Save it"), saved], new Map());
  assert.match(String(block!["text"]), /You:\nHere:\n\n\[You saved a note under the paper: “Risk”\]/);
});

const conversation = (title: string, messages: Message[]) => ({ title, messages }) as Conversation;

test("a note is made from all conversations, with the names of their images", () => {
  const conversations = [
    conversation("Old", [user("What is this?", [image({ id: "a" })]), answer("A bound.")]),
    conversation("New", [user("And this?", [image({ id: "b" }), image({ id: "gone" })]), answer("A proof.")]),
  ];
  const names = summaryImages(conversations);
  assert.deepEqual([...names].map(([name, { id }]) => [name, id]), [["image-1", "a"], ["image-2", "b"], ["image-3", "gone"]]);
  const data = { type: "image/png", base64: "AAAA" };
  const images = new Map([["a", data], ["b", data]]);
  const { content, isComplete } = buildSummary({ details: "Title: P", conversations, names, images, wish: " Short. " });
  assert.equal(isComplete, true);
  const texts = content.map((block) => block["text"]);
  assert.match(
    String(texts[1]),
    /^<conversation title="Old">\nUser:\n\[Captured region \(p\. 3\), image-1\]\nWhat is this\?\n\nYou:\nA bound\.\n<\/conversation>\n\n<conversation title="New">/,
  );
  assert.deepEqual(texts.slice(2), [
    "image-1", "Captured region (p. 3):", undefined,
    "image-2", "Captured region (p. 3):", undefined,
    "Write the note.\n\nThe reader's wish: Short.",
  ]);
});

test("a note about too much leaves out what is oldest", () => {
  const long = (letter: string) => [user(letter), answer(letter.repeat(90_000))];
  const conversations = ["a", "b", "c"].map((letter) => conversation(letter.toUpperCase(), long(letter)));
  const { content, isComplete } = buildSummary({ details: "", conversations, names: new Map(), images: new Map(), wish: "" });
  assert.equal(isComplete, false);
  const text = String(content[1]!["text"]);
  assert.ok(!text.includes("aaaa") && text.includes("bbbb") && text.includes("cccc"));
  assert.equal(content.at(-1)!["text"], "Write the note.");
});

test("the title is taken out of a note", () => {
  assert.deepEqual(splitTitle("\n# James–Stein #1\n\n## Idea\n# Not a title"), { title: "James–Stein #1", body: "## Idea\n# Not a title" });
  assert.deepEqual(splitTitle("Just text"), { title: "", body: "Just text" });
  assert.deepEqual(splitTitle(""), { title: "", body: "" });
});

test("titles come from the question, or from the selection behind a preset", () => {
  const presets = [{ label: "Explain", prompt: "Explain this in detail." }];
  const title = (text: string, attachments: UserMessage["attachments"], items?: UserMessage["selection"]) =>
    makeTitle({ text, attachments, ...(items ? { selection: items } : {}) }, presets);
  assert.equal(title("Explain this in detail.", [selection(0)]), "Explain: “Selected words.”");
  assert.equal(title("Why?", [image()]), "Why?: image, p. 3");
  assert.equal(title("", [image({ origin: "page" })]), "Explain: page, p. 3");
  const question = "How does the bound in Theorem 2 depend on the dimension?";
  assert.equal(title(`${question}\nMore text`, [selection(0)]), question);
  assert.equal(title("y".repeat(200), []).length, 70);
  assert.equal(title(SELECTION_PROMPTS[0]!.prompt, [], items(["A", "B", "C"])), "Compare: “A” and 2 more");
  assert.equal(title(LIBRARY_PROMPTS[0]!.prompt, []), "Overview");
});

test("the user's instructions end the system prompt", () => {
  const settings = {
    about: "paper" as const,
    quickPrompts: [{ label: "A", prompt: "Do A." }],
    interfaceLanguage: "German",
    tools: [],
  };
  const prompt = buildSystemPrompt({ ...settings, instructions: " Use short sentences. " });
  assert.ok(prompt.endsWith("# The user's own instructions\nUse short sentences."));
  assert.match(prompt, /or in German if there are none\.\n- Do A\./);
  assert.ok(!buildSystemPrompt({ ...settings, instructions: "" }).includes("own instructions"));
  assert.ok(!prompt.includes("The user's library"));
  assert.match(buildSystemPrompt({ ...settings, instructions: "", tools: ["save_note"] }), /# The user's library\n- save_note adds/);
});

test("the system prompt fits the kind of conversation and the tools", () => {
  const settings = { instructions: "", quickPrompts: [], interfaceLanguage: "English" };
  const tools = ["read_notes", "search_library", "search_papers"];
  const paper = buildSystemPrompt({ ...settings, about: "paper", tools, itemKey: "ABCD2345" });
  assert.match(paper, /reading companion/);
  assert.match(paper, /- The key of the paper that is open is ABCD2345\./);
  assert.match(paper, /# Papers that are not in the library/);
  const library = buildSystemPrompt({ ...settings, about: "library", tools: ["search_library"] });
  assert.match(library, /librarian/);
  assert.ok(library.includes(LIBRARY_PROMPTS[0]!.prompt) && library.includes(SELECTION_PROMPTS[0]!.prompt));
  assert.ok(!library.includes("# The user's library") && !library.includes("# Papers that are not in the library"));
});

test("a question about the library says what is open and selected", () => {
  const content = buildContent({
    documents: [],
    attachments: [],
    images: new Map(),
    question: "Compare these.",
    view: "Open: the library “My Library”\nSelected (1):\n[ABCD2345] A",
    replay: [],
  });
  assert.deepEqual(content.map((block) => block["text"]), [
    "<zotero>\nOpen: the library “My Library”\nSelected (1):\n[ABCD2345] A\n</zotero>",
    "Compare these.",
  ]);
});

test("a repeated conversation about the library names the items and papers in it", () => {
  const shown: AssistantMessage = {
    ...answer("Two of them fit."),
    blocks: [
      {
        type: "tool",
        id: "1",
        name: "mcp__zotero__show_papers",
        detail: "",
        state: "done",
        papers: [
          { id: "doi:10.1000/182", title: "First [draft]", details: "Doe · 2020", remark: "The origin." },
          { id: "item:1/ABCD2345", title: "Second", details: "" },
        ],
      },
      {
        type: "tool",
        id: "2",
        name: "mcp__zotero__save_note",
        detail: "",
        state: "done",
        item: { key: "N", kind: "note", title: "Plan", place: { libraryID: 1, name: "Reading" } },
      },
    ],
  };
  const question = { ...user("What fits?"), selection: items(["A", "B"]) };
  const [block] = buildReplay([question, shown], new Map());
  const text = String(block!["text"]);
  assert.match(text, /User:\n\[Selected in the library: “A”, “B”\]\nWhat fits\?/);
  assert.match(text, /- \[First \[draft\]\]\(<https:\/\/doi\.org\/10\.1000\/182>\) — Doe · 2020 — The origin\.\n- Second/);
  assert.match(text, /\[You saved a note for “Reading”: “Plan”\]/);
});
