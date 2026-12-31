import assert from "node:assert/strict";
import { test } from "node:test";
import type { DocumentText } from "../../src/plugin/conversations/prompt.ts";
import { describePages, findPassages, parsePages } from "../../src/plugin/library/passages.ts";

const PAGES = [
  `Abstract. ${"x ".repeat(400)}`,
  "We use dropout for\nregularization.",
  "Schrödinger's cat. Dropout again.",
  "",
];
const document: DocumentText = { attachmentKey: "A", title: "T", details: "", pages: PAGES, text: "", file: "f" };
const book: DocumentText = { ...document, pages: null, text: "One long text about cats and dropout." };

test("page numbers", () => {
  assert.deepEqual(parsePages("1-3, 8"), [0, 1, 2, 7]);
  assert.deepEqual(parsePages("pp. 2–3 and 2"), [1, 2]);
  assert.deepEqual(parsePages("0"), []);
  assert.equal(parsePages("5-99999999").length, 1001);
});

test("some of the pages, or as much as there is room for", () => {
  assert.equal(describePages(document, [1, 9], 1000), "[[page 2]]\nWe use dropout for\nregularization.");
  assert.throws(() => describePages(document, [9], 1000), /has 4 pages/);
  assert.match(describePages(document, null, 200), /The text goes on after page 1, up to page 4/);
  assert.match(describePages(document, [1, 2], 60), /regularization\.\n\n\(Too long\. Read on from page 3\.\)$/);
  assert.equal(describePages(book, [0], 1000), book.text);
});

test("passages with the most of the words come first", () => {
  assert.equal(
    findPassages(document, "schrodinger DROPOUT", 1000),
    "[[page 3]] …Schrödinger's cat. Dropout again.…\n\n[[page 2]] …We use dropout for regularization.…",
  );
  assert.equal(findPassages(book, "cats", 1000), "…One long text about cats and dropout.…");
  assert.match(findPassages(document, "attention", 1000), /^Nothing in the text contains “attention”/);
  assert.match(findPassages(document, "dropout", 60), /\(1 more passages\)$/);
});
