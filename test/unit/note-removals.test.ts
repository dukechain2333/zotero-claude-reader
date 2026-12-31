import assert from "node:assert/strict";
import { test } from "node:test";
import { DOMParser } from "linkedom";
import {
  type AnsweredExchange,
  append,
  haveSameText,
  isEmptyNote,
  mergeNotes,
  newConversationNote,
  type NoteContext,
  parseNote,
  removalsIn,
  removeFromNote,
  renderExchange,
  withTitle,
} from "../../src/plugin/notes/conversation-note.ts";
import { placeOf } from "../../src/shared/places.ts";
import type { Attachment, SourceLocation } from "../../src/shared/types.ts";

const context: NoteContext = {
  conversationId: "c1",
  links: {
    fileURI: (key) => `http://zotero.org/users/1/items/${key}`,
    pageLink: (key, page) => (key ? { url: `zotero://open-pdf/library/items/${key}?page=${page}`, label: String(page) } : null),
    itemLink: (key) => `zotero://select/library/items/${key}`,
  },
  images: new Map([["page", "IMGA2345"]]),
};
const source: SourceLocation = {
  attachmentKey: "FILE2345",
  pageIndex: 2,
  position: { type: "FragmentSelector", value: "epubcfi(/6/4[it's]!/4/2,/1:0,/1:9)" },
};
const quote: Attachment = { id: "quote", kind: "text", text: "Selected", source };
const page: Attachment = {
  id: "page",
  kind: "image",
  origin: "page",
  width: 1500,
  height: 2000,
  source: { attachmentKey: "FILE2345", pageIndex: 4 },
};
const [atQuote, atPage] = [placeOf(quote)!, placeOf(page)!];

const exchange = (id: string, attachments: Attachment[] = [], minute = Number(id.slice(1))): AnsweredExchange => ({
  question: { id, role: "user", text: `Question ${id}`, attachments, createdAt: 1798610000000 + minute * 60_000 },
  answer: {
    id: `${id}-a`,
    role: "assistant",
    blocks: [{ type: "text", text: `Answer ${id}.\n\n## With a heading\n\n- and\n- a list` }],
    state: "done",
    model: "claude-opus-5-6",
    createdAt: 0,
  },
});
const write = (...exchanges: AnsweredExchange[]) =>
  exchanges.reduce((note, part) => append(note, renderExchange(part, context)), newConversationNote("Title"));
let count = 0;
const read = (note: string) =>
  parseNote(note, "c1", new DOMParser() as unknown as globalThis.DOMParser, () => `new-${++count}`).exchanges;
const ids = (note: string) => read(note).map(({ question }) => question.id);
const remove = (note: string, ...questions: string[]) => removeFromNote(note, { questions, marks: [] });
/** Without the list of what was removed. */
const plain = (note: string) => note.replace(/(&amp;|\?)removed=[\w,-]+/g, "");

test("a note says which selections have no mark any more", () => {
  const note = write(exchange("q1", [quote, page]), exchange("q2", [quote]));
  const removals = { questions: [], marks: [{ questionId: "q1", place: atQuote }, { questionId: "q1", place: atPage }] };
  const changed = removeFromNote(note, removals);
  assert.deepEqual(removalsIn(changed), removals);
  assert.equal(removeFromNote(changed, removals), changed, "only once");
  const sources = read(changed).flatMap(({ question }) => question.attachments.map((attachment) => attachment.source));
  assert.deepEqual(sources, [{ ...source, unmarked: true }, { ...page.source, unmarked: true }, source]);

  const written = write(exchange("q1", [{ ...quote, source: { ...source, unmarked: true } }]));
  assert.deepEqual(removalsIn(written).marks, [{ questionId: "q1", place: atQuote }], "also if the mark was removed before");
});

test("a deleted question leaves the note together with its answer", () => {
  const all = [exchange("q1", [quote]), exchange("q2", [page]), exchange("q3")] as const;
  const note = write(...all);
  assert.equal(plain(remove(note, "q1")), write(all[1], all[2]));
  assert.equal(plain(remove(note, "q2")), write(all[0], all[2]));
  assert.equal(plain(remove(note, "q3")), write(all[0], all[1]));
  assert.equal(remove(note), note);
});

test("the other devices learn what was deleted", () => {
  const note = write(exchange("q1"), exchange("q2"), exchange("q3"), exchange("q4"));
  const once = remove(note, "q1");
  assert.deepEqual(removalsIn(once).questions, ["q1"]);
  // The link with the list goes away together with its question.
  const twice = remove(once, "q2");
  assert.deepEqual(removalsIn(twice).questions, ["q1", "q2"]);
  assert.deepEqual(ids(twice), ["q3", "q4"]);
  assert.equal(twice.match(/removed=/g)!.length, 1);
  assert.deepEqual(removalsIn(remove(twice, "elsewhere")).questions, ["elsewhere", "q1", "q2"]);
  assert.equal(read(twice)[0]!.question.createdAt, exchange("q3").question.createdAt);
  assert.equal(read(twice)[0]!.answer.model, "claude-opus-5-6");
});

test("what the user has written under a heading of their own stays", () => {
  const mine = "<h2>My thoughts</h2>\n<p>They stay.</p>";
  const note = append(write(exchange("q1")), mine);
  const rest = remove(note, "q1");
  assert.equal(rest, append(newConversationNote("Title"), mine));
  assert.equal(isEmptyNote(rest), false);
  assert.equal(isEmptyNote(remove(write(exchange("q1")), "q1")), true);
  assert.equal(isEmptyNote('<div data-schema-version="9"><h1>Title</h1>\n<p><img data-attachment-key="IMGA2345"></p></div>'), false);
});

test("a note that the user has rearranged only loses the link", () => {
  const note = write(exchange("q1"), exchange("q2"));
  const inList = note.replace(/<h2>Question q1<\/h2>\n(<p>.*?<\/p>)/, "<ul><li><h2>Question q1</h2>$1</li></ul>");
  assert.notEqual(inList, note);
  const rest = remove(inList, "q1");
  assert.match(rest, /Question q1/);
  assert.deepEqual(ids(rest), ["q2"]);

  const markers = [...note.matchAll(/<p>(<a href="zotero:\/\/claude-reader.*?<\/a>)<\/p>/g)].map(([, link]) => link!);
  const inOneLine = `<h2>Both</h2>\n<p>${markers.join(" ")}</p>\n<p>Text</p>`;
  assert.deepEqual(ids(remove(inOneLine, "q1")), ["q2"]);
  assert.deepEqual(ids(remove(inOneLine, "q2")), ["q1"]);

  const copied = append(note, note.slice(note.indexOf("<h2>Question q1"), note.indexOf("<h2>Question q2")));
  assert.deepEqual(ids(copied), ["q1", "q2", "q1"]);
  assert.deepEqual(ids(remove(copied, "q1")), ["q2"], "copies go too");
});

test("what two devices have removed is gone in both of their notes", () => {
  const all = ["q1", "q2", "q3"].map((id) => exchange(id, [quote]));
  const base = write(...all);
  const mark = { questions: [], marks: [{ questionId: "q3", place: atQuote }] };
  const ours = append(remove(base, "q1"), renderExchange(exchange("q5"), context));
  const theirs = append(removeFromNote(remove(base, "q2"), mark), renderExchange(exchange("q4"), context));
  assert.equal(haveSameText(ours, theirs), true);
  const merged = mergeNotes(ours, theirs);
  assert.equal(mergeNotes(theirs, ours), merged, "both devices get the same note");
  assert.deepEqual(ids(merged), ["q3", "q4", "q5"]);
  assert.deepEqual(removalsIn(merged), { questions: ["q1", "q2"], marks: mark.marks });

  // Nothing is left of what both had.
  const [here, there] = [remove(ours, "q2", "q3"), theirs];
  assert.equal(haveSameText(here, there), true);
  assert.deepEqual(ids(mergeNotes(here, there)), ["q4", "q5"]);

  const edited = theirs.replace("Answer q3.", "My answer.");
  assert.equal(haveSameText(ours, edited), false, "the user has to choose between edits");
  assert.match(mergeNotes(edited, ours), /My answer\./);
  assert.deepEqual(ids(mergeNotes(edited, ours)), ["q3", "q4", "q5"]);
});

test("the title of a deleted question does not get in the way", () => {
  const [one, two, three, four] = ["q1", "q2", "q3", "q4"].map((id) => exchange(id)) as [AnsweredExchange, AnsweredExchange, AnsweredExchange, AnsweredExchange];
  const ours = withTitle(remove(write(one, two, three), "q1"), "About q2");
  const theirs = write(one, two, three, four);
  for (const merged of [mergeNotes(ours, theirs), mergeNotes(theirs, ours)]) {
    assert.match(merged, /<h1>Claude: About q2<\/h1>/);
    assert.deepEqual(ids(merged), ["q2", "q3", "q4"]);
  }
  assert.equal(haveSameText(ours, theirs), true);
  assert.equal(haveSameText(theirs, ours), true);
  // Neither of the titles is about a question that is still there.
  assert.equal(haveSameText(withTitle(remove(ours, "q3"), "$& own"), withTitle(remove(theirs, "q2"), "Other")), true);
  assert.equal(haveSameText(ours, withTitle(remove(theirs, "q1"), "Renamed")), false, "the user has renamed one of them");
});

test("a selection that is too long for the note comes back without a mark", () => {
  const { position, ...withoutPosition } = source;
  const note = write(exchange("q1", [{ ...quote, source: withoutPosition }]));
  assert.deepEqual(read(note)[0]!.question.attachments[0]!.source, withoutPosition);
});
