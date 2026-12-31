import assert from "node:assert/strict";
import { test } from "node:test";
import { isSafeLink, pageOfPaper, parseLibraryLink } from "../../src/shared/links.ts";

test("addresses of items, collections and pages in the library are understood", () => {
  assert.deepEqual(parseLibraryLink("zotero://select/library/items/ABCD2345"), {
    kind: "item",
    key: "ABCD2345",
    isFile: false,
  });
  assert.deepEqual(parseLibraryLink("zotero://select/groups/123/collections/ABCD2345"), {
    kind: "collection",
    key: "ABCD2345",
    isFile: false,
    groupID: 123,
  });
  assert.deepEqual(parseLibraryLink("zotero://open-pdf/library/items/ABCD2345?page=3"), {
    kind: "item",
    key: "ABCD2345",
    isFile: true,
    page: 3,
  });
});

test("only web addresses and places in the library can be opened from an answer", () => {
  assert.ok(isSafeLink("https://example.com/a"));
  assert.ok(isSafeLink("zotero://select/library/items/ABCD2345"));
  for (const url of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "chrome://zotero/content/",
    "zotero://debug/",
    "zotero://attachment/library/items/ABCD2345/",
    "zotero://select/library/items/ABCD2345/../../debug",
    "zotero://select/library/items/ABCD2345?page=3&x=1",
    " https://example.com",
  ]) {
    assert.ok(!isSafeLink(url), url);
  }
});

test("papers have a web page, unless they are only in the library", () => {
  assert.equal(pageOfPaper("doi:10.1000/182"), "https://doi.org/10.1000/182");
  assert.equal(pageOfPaper("doi:10.1002/(sici)1:2<3::a#4>5"), "https://doi.org/10.1002/(sici)1:2%3C3::a%234%3E5");
  assert.equal(pageOfPaper("arxiv:1706.03762"), "https://arxiv.org/abs/1706.03762");
  assert.equal(pageOfPaper("url:https://example.com/a"), "https://example.com/a");
  assert.equal(pageOfPaper("url:javascript:alert(1)"), "");
  assert.equal(pageOfPaper("item:1/ABCD2345"), "");
  assert.equal(pageOfPaper("nothing"), "");
});
