import assert from "node:assert/strict";
import { test } from "node:test";
import { findDOI, identifiersOf, idOf, normalizeTitle, parseIdentifier } from "../../src/plugin/papers/identifiers.ts";

const id = (text: string) => {
  const identifier = parseIdentifier(text);
  return identifier && idOf(identifier);
};

test("DOIs are found in every form that people write them", () => {
  assert.equal(id("10.1038/s41586-021-03819-2"), "doi:10.1038/s41586-021-03819-2");
  assert.equal(id("doi: 10.1145/3292500.3330701."), "doi:10.1145/3292500.3330701");
  assert.equal(id("https://doi.org/10.1000/ABC"), "doi:10.1000/abc");
  assert.equal(id("(https://doi.org/10.1016/S0140-6736(20)30183-5)"), "doi:10.1016/s0140-6736(20)30183-5");
  assert.equal(id("https://dl.acm.org/doi/pdf/10.1145/3292500.3330701?download=true"), "doi:10.1145/3292500.3330701");
  assert.equal(
    id("https://www.frontiersin.org/articles/10.3389/fpsyg.2020.01234/full"),
    "doi:10.3389/fpsyg.2020.01234",
  );
  assert.equal(
    id("https://link.springer.com/content/pdf/10.1007%2Fs11263-015-0816-y.pdf"),
    "doi:10.1007/s11263-015-0816-y",
  );
  assert.equal(id("https://www.nature.com/articles/s41586-021-03819-2.pdf"), "doi:10.1038/s41586-021-03819-2");
  assert.equal(findDOI("no identifier here"), null);
});

test("arXiv papers have one id, whatever the version and the form", () => {
  for (const text of [
    "1706.03762",
    "arXiv:1706.03762v7",
    "https://arxiv.org/abs/1706.03762v2",
    "http://arxiv.org/pdf/1706.03762.pdf",
    "https://doi.org/10.48550/arXiv.1706.03762",
  ]) {
    assert.equal(id(text), "arxiv:1706.03762", text);
  }
  assert.equal(id("arXiv:hep-th/9711200"), "arxiv:hep-th/9711200");
});

test("other identifiers", () => {
  assert.equal(id("PMID: 34265844"), "pmid:34265844");
  assert.equal(id("https://pubmed.ncbi.nlm.nih.gov/34265844/"), "pmid:34265844");
  assert.equal(id("0-262-03384-4"), "isbn:9780262033848");
  assert.equal(id("ISBN 978-0-262-03384-8"), "isbn:9780262033848");
  assert.equal(id("978-0-262-03384-9"), null, "the check digit is wrong");
  assert.equal(id("https://openalex.org/W3177828909"), "openalex:W3177828909");
  assert.equal(id("https://example.org/paper"), "url:https://example.org/paper");
  assert.equal(id("url:https://example.org/paper"), "url:https://example.org/paper");
  for (const address of ["file:///etc/hosts", "url:file:///etc/hosts", "url:javascript:alert(1)", "chrome://zotero/"])
    assert.equal(id(address), null, address);
  assert.equal(id("Attention is all you need"), null);
  assert.equal(id("2017"), null);
});

test("an id can be read back", () => {
  for (const text of [
    "doi:10.1000/182",
    "arxiv:1706.03762",
    "pmid:123",
    "isbn:9780262033848",
    "openalex:W1",
    "s2:ab12",
  ]) {
    assert.equal(id(text), text);
  }
});

test("an item in the library is known by all of its identifiers", () => {
  assert.deepEqual(
    identifiersOf({
      DOI: "10.48550/arXiv.1706.03762",
      url: "http://arxiv.org/abs/1706.03762",
      archiveID: "arXiv:1706.03762",
      extra: "arXiv:1706.03762 [cs]\nPMID: 123\nCitation Key: vaswani2017",
    }),
    ["arxiv:1706.03762", "pmid:123"],
  );
  assert.deepEqual(identifiersOf({ ISBN: "978-0-262-03384-8 0-262-03384-4" }), ["isbn:9780262033848"]);
  assert.deepEqual(identifiersOf({ url: "https://example.org/a" }), []);
});

test("titles are the same in spite of case, accents, markup and punctuation", () => {
  assert.equal(normalizeTitle("Attention Is All You Need."), normalizeTitle("Attention is <i>all</i> you need"));
  assert.equal(normalizeTitle("Über die Quantenmechanik"), normalizeTitle("Uber die Quanten-mechanik"));
  assert.equal(normalizeTitle("深度学习:综述"), normalizeTitle("深度学习——综述"));
});
