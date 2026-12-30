import assert from "node:assert/strict";
import { test } from "node:test";
import { DOMParser } from "linkedom";
import {
  type AnsweredExchange,
  append,
  changedTitle,
  haveSameText,
  isConversationNote,
  mergeNotes,
  newConversationNote,
  type NoteContext,
  parseNote,
  questionsIn,
  renderExchange,
  shortenExchange,
  withTitle,
} from "../../src/plugin/notes/conversation-note.ts";
import { toExchanges } from "../../src/shared/messages.ts";
import type { AssistantMessage, Block, UserMessage } from "../../src/shared/types.ts";

const context: NoteContext = {
  conversationId: "5f3c-c1",
  links: {
    fileURI: (key) => `http://zotero.org/users/1/items/${key}`,
    pageLink: (key, page) =>
      key ? { url: `zotero://open-pdf/library/items/${key}?page=${page}`, label: String(page + 100) } : null,
    itemLink: (key) => `zotero://select/library/items/${key}`,
  },
  images: new Map([["local-image", "IMGA2345"], ["local-page", "IMGB2345"]]),
};
const position = { pageIndex: 2, rects: [[10.5, 20, 200, 32]] };

const exchange = (
  id: string,
  question: Partial<UserMessage>,
  answer: string,
  more: Partial<AssistantMessage> = {},
): AnsweredExchange => ({
  question: { id, role: "user", text: "Why?", attachments: [], createdAt: 1798610000000, ...question },
  answer: {
    id: `${id}-a`,
    role: "assistant",
    blocks: [{ type: "tool", id: "t", name: "Read", detail: "x", state: "done" }, { type: "text", text: answer }],
    state: "done",
    model: "claude-opus-5-6",
    attachmentKey: "FILE2345",
    createdAt: 1798610000000,
    ...more,
  },
});

let count = 0;
const parser = new DOMParser() as unknown as globalThis.DOMParser;
const parse = (note: string) => parseNote(note, "5f3c-c1", parser, () => `new-${++count}`);
const write = (...exchanges: AnsweredExchange[]) =>
  exchanges.reduce((note, part) => append(note, renderExchange(part, context)), newConversationNote("A <title>"));

test("a conversation comes back from its note", () => {
  const long = `First line\nsecond line\n\n${"A long question. ".repeat(12).trim()}`;
  const first = exchange(
    "q-1",
    {
      text: long,
      attachments: [
        { id: "1", kind: "text", text: "Selected <words>", comment: "my\ncomment", source: { attachmentKey: "FILE2345", pageIndex: 2, pageLabel: "103", position } },
        { id: "local-image", kind: "image", origin: "region", width: 900, height: 300, source: { attachmentKey: "FILE2345", pageIndex: 2, position } },
        { id: "local-page", kind: "image", origin: "page", width: 1500, height: 2000, source: { attachmentKey: "FILE2345", pageIndex: 4 } },
      ],
    },
    "## Because\n\nof **this** [p. 3].\n\n$$\na^2\n$$",
  );
  const second = exchange("q-2", { createdAt: 1798610060000 }, "Short.", { model: undefined, attachmentKey: undefined });
  const note = write(first, second);

  assert.deepEqual(questionsIn(note).map(({ questionId }) => questionId), ["q-1", "q-2"]);
  assert.equal(questionsIn(note)[0]!.conversationId, "5f3c-c1");

  const { title, exchanges } = parse(note);
  assert.equal(title, "A <title>");
  assert.equal(exchanges.length, 2);
  const [one, two] = exchanges as [AnsweredExchange, AnsweredExchange];
  assert.equal(one.question.id, "q-1");
  assert.equal(one.question.text, long);
  assert.equal(one.question.createdAt, 1798610000000);
  assert.deepEqual(
    one.question.attachments.map((attachment) => ({ ...attachment, id: attachment.kind === "text" ? "" : attachment.id })),
    [
      { ...first.question.attachments[0]!, id: "" },
      { ...first.question.attachments[1]!, id: "IMGA2345" },
      { ...first.question.attachments[2]!, id: "IMGB2345" },
    ],
  );
  assert.deepEqual(one.answer.blocks, [{ type: "text", text: "## Because\n\nof **this** [p. 3].\n\n$$\na^2\n$$" }]);
  assert.equal(one.answer.model, "claude-opus-5-6");
  assert.equal(one.answer.attachmentKey, "FILE2345");
  assert.equal(two.question.text, "Why?");
  assert.deepEqual(two.answer.blocks, [{ type: "text", text: "Short." }]);
});

test("a note shows quotes, printed page numbers and the model", () => {
  const source = { attachmentKey: "FILE2345", pageIndex: 2, position };
  const html = renderExchange(exchange("q", { text: "", attachments: [{ id: "1", kind: "text", text: "Words", source }] }, "Yes [p. 3]."), context);
  assert.match(html, /^<h2>Explain this\.<\/h2>\n<blockquote>/);
  assert.match(html, /“Words”<\/span> \(<a href="zotero:\/\/open-pdf\/library\/items\/FILE2345\?page=3">p\. 103<\/a>\)/);
  assert.match(html, /Opus 5\.6 · /);
  assert.match(html, /<p>Yes \[<a href="[^"]+page=3">p\. 103<\/a>\]\.<\/p>$/);
});

test("notes and pictures that Claude has saved stay part of the answer", () => {
  const save = (key: string, name: string, title: string, id = key): Block => ({
    type: "tool",
    id,
    name: `mcp__claude-reader__${name}`,
    detail: title,
    state: "done",
    item: { key, kind: name === "save_note" ? "note" : "image", title },
  });
  const blocks: Block[] = [
    { type: "text", text: "Here is a picture." },
    save("PICT2345", "save_picture", "First try", "first"),
    save("PICT2345", "save_picture", "Shrinkage: before & after"),
    { type: "text", text: "It shows $x$." },
    save("NOTE2345", "save_note", "James–Stein"),
  ];
  const note = write(exchange("q-1", {}, "", { blocks }));
  assert.match(note, /<a href="zotero:\/\/select\/library\/items\/PICT2345">Picture: Shrinkage: before &amp; after<\/a>/);
  assert.ok(!note.includes("First try"), "Claude has replaced this picture");
  assert.deepEqual(parse(note).exchanges[0]!.answer.blocks, [blocks[0], ...blocks.slice(2)]);

  const linked = note.replace("It shows", '<a href="zotero://select/library/items/USER2345">My item</a> shows');
  assert.equal(parse(linked).exchanges[0]!.answer.blocks.length, 4, "a link that the user adds stays text");
});

test("what the user writes into a note stays in place", () => {
  const note = write(exchange("q-1", {}, "One."), exchange("q-2", {}, "Two."));
  const edited = note
    .replace("<p>One.</p>", "<p>One.</p>\n<h2>My own heading</h2>\n<p>My thoughts</p>")
    .replace(/<h1>.*<\/h1>/, "<p>Before</p>");
  const { title, exchanges } = parse(edited);
  assert.equal(title, null);
  assert.deepEqual(
    exchanges.map(({ question, answer }) => [question.text, answer.blocks]),
    [
      ["Why?", [{ type: "text", text: "One.\n\n# My own heading\n\nMy thoughts" }]],
      ["Why?", [{ type: "text", text: "Two." }]],
    ],
  );
});

test("the heading of a note is the title of the conversation", () => {
  const note = write(exchange("q-1", {}, "One."));
  assert.equal(changedTitle(note, "A <title>", parser), null);
  const renamed = withTitle(note, "$& new");
  assert.equal(changedTitle(renamed, "A <title>", parser), "$& new");
  const byUser = note.replace(/<h1>.*<\/h1>/, "<h1>My <em>own</em>\ntitle</h1>");
  assert.equal(changedTitle(byUser, "A <title>", parser), "My own title");
  const without = note.replace(/<h1>.*<\/h1>/, "");
  assert.equal(changedTitle(without, "A <title>", parser), null);
  assert.equal(withTitle(without, "New"), without);
  assert.match(newConversationNote("Long", 2), /<h1>Claude: Long \(part 2\)<\/h1>/);
});

test("a note of the user with a copied answer is not the conversation", () => {
  const note = write(exchange("q-1", {}, "One."));
  assert.equal(isConversationNote(note, []), true);
  assert.equal(isConversationNote(note.replace("Claude: ", ""), ["Claude conversation"]), true);
  assert.equal(isConversationNote(note.replace("Claude: ", ""), ["mine"]), false);
  assert.equal(isConversationNote("<h1>Claude: x</h1>", ["Claude conversation"]), false);
});

test("a note can hold a part of another conversation", () => {
  const other = append(write(exchange("q-1", {}, "One.")), renderExchange(exchange("q-9", {}, "Nine."), { ...context, conversationId: "other" }));
  assert.deepEqual(parse(other).exchanges.map(({ question }) => question.id), ["q-1"]);
});

test("a huge exchange gets shorter", () => {
  const source = { attachmentKey: "FILE2345", position };
  const quote = { id: "1", kind: "text" as const, text: "word ".repeat(50_000), source };
  const short = shortenExchange(exchange("q", { text: "y".repeat(90_000), attachments: [quote] }, "A paragraph.\n\n".repeat(20_000)));
  assert.ok(renderExchange(short, context).length < 40_000);
  assert.match(renderExchange(short, context), /too long for a note\.<\/em><\/p>$/);
});

test("answers are added inside of the element around the note", () => {
  const saved = '<div data-citation-items="%5B%5D" data-schema-version="8"><p>x</p>\n</div>';
  assert.equal(append(saved, "<p>y</p>"), '<div data-citation-items="%5B%5D" data-schema-version="9"><p>x</p>\n<p>y</p>\n</div>');
  assert.equal(append("<p>x</p>", "<p>y</p>"), "<p>x</p>\n<p>y</p>\n");
});

test("answers from two devices come together in one note", () => {
  const at = (minute: number) => ({ createdAt: 1798610000000 + minute * 60_000 });
  const shared = [exchange("q-1", at(0), "One."), exchange("q-2", at(1), "Two.\n\n### A heading\n\nMore.")];
  const [here, there] = [exchange("q-3", at(3), "Here."), exchange("q-4", at(2), "There.")];
  const [ours, theirs] = [write(...shared, here), write(...shared, there)];
  const both = write(...shared, there, here);
  assert.equal(haveSameText(ours, theirs), true);
  assert.equal(mergeNotes(ours, theirs), both);
  assert.equal(mergeNotes(theirs, ours), both, "both devices get the same note");
  const saved = (note: string) => note.replace("<div ", '<div data-citation-items="%5B%5D" ').trimEnd();
  assert.equal(mergeNotes(saved(ours), saved(theirs)), saved(both));
  assert.equal(mergeNotes(ours, write(...shared)), ours, "nothing new");
  assert.equal(mergeNotes(write(...shared), ours), ours);
});

test("only the user can choose between edits, and new answers stay", () => {
  const [one, two, here, there] = ["q-1", "q-2", "q-3", "q-4"].map((id) => exchange(id, {}, `Answer ${id}.`));
  const [ours, theirs] = [write(one!, two!, here!), write(one!, two!, there!)];
  const edited = theirs.replace("Answer q-1.", "My answer.");
  assert.equal(haveSameText(ours, edited), false);
  assert.equal(mergeNotes(ours, edited), write(one!, two!, here!, there!));
  assert.equal(mergeNotes(edited, ours), write(one!, two!, there!, here!).replace("Answer q-1.", "My answer."));
  assert.equal(haveSameText(ours, withTitle(theirs, "Other")), false, "title");
  assert.equal(haveSameText(ours, append(write(one!, two!), "<p>My remark</p>")), false, "remark at the end");
  assert.equal(haveSameText(ours, write(two!, there!)), false, "an exchange that is gone");
  assert.equal(mergeNotes(write(two!, there!), ours), write(two!, there!, here!), "it stays away");
  const headless = ours.replace(/<h2>Why\?<\/h2>(?!.*<h2>)/s, "");
  assert.deepEqual(parse(mergeNotes(theirs, headless)).exchanges.map(({ question }) => question.id), ["q-1", "q-2", "q-4", "q-3"]);
});

test("each question is paired with its answer", () => {
  const { question, answer } = exchange("q", {}, "Yes.");
  const open = { ...question, id: "q2" };
  assert.deepEqual(toExchanges([question, answer, open]), [{ question, answer }, { question: open }]);
});
