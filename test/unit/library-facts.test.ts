import assert from "node:assert/strict";
import { test } from "node:test";
import {
  describeCollections,
  describeFacts,
  formatRef,
  type ItemFacts,
  type ItemFilter,
  matches,
  ORDERS,
  parseRef,
  rankByWords,
} from "../../src/plugin/library/facts.ts";

const PAPER: ItemFacts = {
  ref: "LMMZ3PXD",
  type: "conferencePaper",
  title: "Attention Is All You Need",
  creators: ["Ashish Vaswani", "Noam Shazeer", "Niki Parmar", "Jakob Uszkoreit", "Kurt Gödel"],
  date: "2017-06-12",
  publication: "NeurIPS",
  doi: "",
  hasAbstract: true,
  tags: ["nlp", "classic"],
  collections: ["Transformers/Language"],
  files: ["PDF"],
  noteCount: 1,
  added: "2026-01-31 12:00:00",
  modified: "2026-02-01 08:00:00",
};

const EMPTY: ItemFacts = {
  ref: "groups/12/5YXCFGTG",
  type: "webpage",
  title: "",
  creators: [],
  date: "",
  publication: "",
  doi: "",
  hasAbstract: false,
  tags: [],
  collections: [],
  files: [],
  noteCount: 0,
  added: "2025-01-01 00:00:00",
  modified: "2025-01-01 00:00:00",
};

test("an item has to meet all conditions", () => {
  const cases: [ItemFilter, boolean][] = [
    [{}, true],
    [{ title: "attention is", author: "godel", publication: "neurips", type: "ConferencePaper" }, true],
    [{ author: "Hinton" }, false],
    [{ year_from: 2017, year_to: 2017 }, true],
    [{ year_from: 2018 }, false],
    [{ year_to: 2016 }, false],
    [{ tags: ["nlp"], without_tags: ["NLP"] }, true],
    [{ tags: ["nlp", "vision"] }, false],
    [{ without_tags: ["classic"] }, false],
    [{ missing: ["doi"] }, true],
    [{ missing: ["doi", "pdf"] }, false],
    [{ added_after: "2026-01-31" }, true],
    [{ added_after: "2026-02-01" }, false],
    [{ modified_after: "2026-02-01" }, true],
  ];
  for (const [filter, expected] of cases) assert.equal(matches(PAPER, filter), expected, JSON.stringify(filter));
});

test("an item without a date is in no range of years", () => {
  assert.equal(matches(EMPTY, { year_to: 2030 }), false);
  assert.equal(matches(EMPTY, { year_from: 1900 }), false);
  assert.ok(
    matches(EMPTY, {
      missing: ["date", "author", "file", "pdf", "tags", "collection", "notes", "abstract", "publication"],
    }),
  );
});

test("one line says what matters about an item", () => {
  assert.equal(
    describeFacts(PAPER),
    "[LMMZ3PXD] Attention Is All You Need · Ashish Vaswani, Noam Shazeer, Niki Parmar, et al. · 2017 · " +
      "conferencePaper in NeurIPS · PDF · 1 note · tags: nlp, classic · in: Transformers/Language",
  );
  assert.equal(describeFacts(EMPTY), "[groups/12/5YXCFGTG] (no title) · webpage · no file");
  const note: ItemFacts = { ...EMPTY, ref: "UG75TI43", type: "note", title: "Ideas", parent: "[LMMZ3PXD] Attention" };
  assert.equal(describeFacts(note), "[UG75TI43] Ideas · note · belongs to [LMMZ3PXD] Attention");
});

test("orders", () => {
  assert.deepEqual([EMPTY, PAPER].sort(ORDERS.added), [PAPER, EMPTY]);
  assert.deepEqual([PAPER, EMPTY].sort(ORDERS.title), [EMPTY, PAPER]);
});

test("items with more of the words come first", () => {
  assert.deepEqual(
    rankByWords([
      [1, 2],
      [2, 3],
      [2, 3],
    ]),
    [2, 3, 1],
  );
});

test("collections are an indented list, without the deepest levels if there are too many", () => {
  const nodes = [
    { key: "A", name: "Vision", parentKey: "B", count: 2 },
    { key: "B", name: "Transformers", parentKey: null, count: 1 },
    { key: "C", name: "Biology", parentKey: null, count: 0 },
  ];
  assert.equal(
    describeCollections(nodes, 10),
    "- Biology [C], 0 items\n- Transformers [B], 1 item\n  - Vision [A], 2 items",
  );
  assert.equal(
    describeCollections(nodes, 2),
    "- Biology [C], 0 items\n- Transformers [B], 1 item\n(and 1 more collection)",
  );
  assert.equal(describeCollections([], 2), "");
});

test("names of items and collections", () => {
  const user = { key: "LMMZ3PXD" };
  const group = { groupID: 123, key: "LMMZ3PXD" };
  for (const text of [
    "LMMZ3PXD",
    " item:LMMZ3PXD",
    "zotero://select/library/items/LMMZ3PXD",
    "zotero://open-pdf/library/items/LMMZ3PXD?page=3",
  ]) {
    assert.deepEqual(parseRef(text), user, text);
  }
  for (const text of ["groups/123/LMMZ3PXD", "zotero://select/groups/123/collections/LMMZ3PXD"]) {
    assert.deepEqual(parseRef(text), group, text);
  }
  for (const text of ["", "lmmz3pxd", "Transformers", "LMMZ3PX0", "doi:10.1000/182", "https://example.org/LMMZ3PXD"]) {
    assert.equal(parseRef(text), null, text);
  }
  assert.equal(formatRef(user), "LMMZ3PXD");
  assert.equal(formatRef(group), "groups/123/LMMZ3PXD");
});
