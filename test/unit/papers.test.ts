import assert from "node:assert/strict";
import { test } from "node:test";
import { DOMParser } from "linkedom";
import { describePaper, mergeResults, shortAuthors, toCard } from "../../src/plugin/papers/results.ts";
import {
  describeRequest,
  type FoundPaper,
  lookupRequest,
  openAlexRelationRequest,
  type PaperQuery,
  plainText,
  readAnswer,
  readCiting,
  readReferences,
  scholarRelationRequest,
  searchRequest,
  type ServiceName,
} from "../../src/plugin/papers/sources.ts";

const read = (service: ServiceName, answer: unknown) =>
  readAnswer(service, typeof answer === "string" ? answer : JSON.stringify(answer), new DOMParser() as any);

const parametersOf = (service: ServiceName, query: Partial<PaperQuery>) =>
  Object.fromEntries(new URL(searchRequest(service, { text: "", limit: 5, ...query }).url).searchParams);

test("Crossref", () => {
  const work = {
    DOI: "10.1038/S41586-021-03819-2",
    type: "journal-article",
    title: ["Highly accurate protein structure prediction with <i>AlphaFold</i>"],
    author: [{ given: "John", family: "Jumper" }, { name: "The Consortium" }],
    issued: { "date-parts": [[2021, 7, 15]] },
    "container-title": ["Nature"],
    "is-referenced-by-count": 53497,
    abstract: "<jats:title>Abstract</jats:title>\n <jats:p>Proteins are essential to life &amp; more.</jats:p>",
  };
  const expected: FoundPaper = {
    id: "doi:10.1038/s41586-021-03819-2",
    ids: ["doi:10.1038/s41586-021-03819-2"],
    title: "Highly accurate protein structure prediction with AlphaFold",
    authors: ["John Jumper", "The Consortium"],
    year: 2021,
    venue: "Nature",
    abstract: "Proteins are essential to life & more.",
    citations: 53497,
  };
  assert.deepEqual(
    read("Crossref", { message: { items: [work, { DOI: "10.1/x", type: "component", title: ["Fig. 1"] }] } }),
    [expected],
  );
  assert.deepEqual(read("Crossref", { message: work }), [expected]);
  assert.deepEqual(read("Crossref", { message: { items: [{ DOI: "10.1/no-title", type: "journal-article" }] } }), []);
});

test("arXiv", () => {
  const feed = `<?xml version='1.0' encoding='UTF-8'?>
    <feed xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns="http://www.w3.org/2005/Atom">
      <title>arXiv Query</title>
      <entry>
        <id>http://arxiv.org/abs/1706.03762v7</id>
        <title>Attention Is All
          You Need</title>
        <published>2017-06-12T17:57:34Z</published>
        <summary>The dominant sequence transduction models.</summary>
        <author><name>Ashish Vaswani</name></author>
        <author><name>Noam Shazeer</name></author>
      </entry>
      <entry><id>http://arxiv.org/api/errors#incorrect_id_format</id><title>Error</title></entry>
    </feed>`;
  assert.deepEqual(read("arXiv", feed), [
    {
      id: "arxiv:1706.03762",
      ids: ["arxiv:1706.03762"],
      title: "Attention Is All You Need",
      authors: ["Ashish Vaswani", "Noam Shazeer"],
      year: 2017,
      venue: "arXiv",
      abstract: "The dominant sequence transduction models.",
      pdf: "https://arxiv.org/pdf/1706.03762",
    },
  ]);
});

test("Europe PMC", () => {
  const result = {
    pmid: "43231244",
    doi: "10.2196/106441",
    title: "Population-Level Profiling.",
    authorList: {
      author: [{ fullName: "Rizwan M", lastName: "Rizwan", firstName: "Muhammad" }, { collectiveName: "Group" }],
    },
    journalInfo: { journal: { title: "JMIR Infodemiology" } },
    pubYear: "2026",
    abstractText: "<h4>Background</h4>Depression frequently co-occurs.",
    citedByCount: 0,
    fullTextUrlList: {
      fullTextUrl: [
        { availabilityCode: "S", documentStyle: "pdf", url: "https://example.org/paid.pdf" },
        { availabilityCode: "OA", documentStyle: "pdf", url: "https://europepmc.org/articles/PMC1?pdf=render" },
      ],
    },
  };
  assert.deepEqual(read("Europe PMC", { resultList: { result: [result] } }), [
    {
      id: "doi:10.2196/106441",
      ids: ["doi:10.2196/106441", "pmid:43231244"],
      title: "Population-Level Profiling",
      authors: ["Muhammad Rizwan", "Group"],
      year: 2026,
      venue: "JMIR Infodemiology",
      abstract: "Background Depression frequently co-occurs.",
      citations: 0,
      pdf: "https://europepmc.org/articles/PMC1?pdf=render",
    },
  ]);
});

test("OpenAlex", () => {
  const work = {
    id: "https://openalex.org/W3177828909",
    doi: "https://doi.org/10.1038/s41586-021-03819-2",
    ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/34265844" },
    title: "AlphaFold",
    publication_year: 2021,
    authorships: [{ author: { display_name: "John Jumper" } }, { author: null }],
    primary_location: { source: null },
    best_oa_location: { pdf_url: "https://www.nature.com/articles/s41586-021-03819-2.pdf" },
    cited_by_count: 3,
    abstract_inverted_index: { are: [1], Proteins: [0, 3], essential: [2] },
  };
  const [paper] = read("OpenAlex", { results: [work] });
  assert.deepEqual(paper, {
    id: "doi:10.1038/s41586-021-03819-2",
    ids: ["doi:10.1038/s41586-021-03819-2", "pmid:34265844", "openalex:W3177828909"],
    title: "AlphaFold",
    authors: ["John Jumper"],
    year: 2021,
    abstract: "Proteins are essential Proteins",
    citations: 3,
    pdf: "https://www.nature.com/articles/s41586-021-03819-2.pdf",
  });
  assert.deepEqual(read("OpenAlex", work), [paper]);
});

test("Semantic Scholar", () => {
  const sha = "032274e57f7d8b456bd255fe76b909b2c1d7458e";
  const paper = {
    paperId: sha,
    externalIds: { ArXiv: "1705.04304", DOI: "10.48550/arXiv.1705.04304" },
    title: "A Deep Reinforced Model for Abstractive Summarization",
    venue: "",
    year: 2017,
    citationCount: 1813,
    openAccessPdf: { url: "" },
    authors: [{ name: "Romain Paulus" }],
    abstract: null,
  };
  const expected = {
    id: "arxiv:1705.04304",
    ids: ["arxiv:1705.04304", `s2:${sha}`],
    title: "A Deep Reinforced Model for Abstractive Summarization",
    authors: ["Romain Paulus"],
    year: 2017,
    citations: 1813,
    pdf: "https://arxiv.org/pdf/1705.04304",
  };
  assert.deepEqual(read("Semantic Scholar", { data: [paper] }), [expected]);
  assert.deepEqual(read("Semantic Scholar", { data: [{ citedPaper: paper }, { citedPaper: { title: "No id" } }] }), [
    expected,
  ]);
  assert.deepEqual(read("Semantic Scholar", { recommendedPapers: [paper] }), [expected]);
});

test("a search is put the way each service wants it", () => {
  const query = { text: "attention is all you need", author: "Vaswani", yearFrom: 2017, yearTo: 2018 };
  assert.equal(parametersOf("Crossref", query)["filter"], "from-pub-date:2017,until-pub-date:2018");
  assert.equal(
    parametersOf("arXiv", query)["search_query"],
    '(ti:"attention is all you need" OR (all:attention AND all:all AND all:you AND all:need)) AND au:"Vaswani" AND submittedDate:[201701010000 TO 201812312359]',
  );
  assert.equal(parametersOf("arXiv", { text: "graph networks" })["search_query"], "(all:graph AND all:networks)");
  assert.equal(
    parametersOf("Europe PMC", { text: "a (b): c", yearFrom: 2020 })["query"],
    "(a  b   c) AND PUB_YEAR:[2020 TO 3000]",
  );
  assert.equal(
    parametersOf("OpenAlex", { ...query, author: undefined, yearTo: undefined })["filter"],
    "publication_year:2017-",
  );
  assert.equal(parametersOf("Semantic Scholar", query)["year"], "2017-2018");
  assert.equal(parametersOf("Crossref", { text: "x" })["filter"], undefined);
  assert.deepEqual(searchRequest("OpenAlex", { text: "x", limit: 1 }, "key").headers, { Authorization: "Bearer key" });
  assert.equal(searchRequest("OpenAlex", { text: "x", limit: 1 }).headers, undefined);
});

test("a paper is looked up where its identifier is known", () => {
  const url = (service: ServiceName, kind: "doi" | "arxiv" | "pmid" | "isbn", value: string) =>
    lookupRequest(service, { kind, value })?.url.split("?")[0];
  assert.equal(
    url("Crossref", "doi", "10.1016/s0140-6736(20)30183-5"),
    "https://api.crossref.org/works/10.1016%2Fs0140-6736(20)30183-5",
  );
  assert.equal(url("Crossref", "arxiv", "1706.03762"), undefined);
  assert.equal(url("OpenAlex", "arxiv", "1706.03762"), "https://api.openalex.org/works/doi:10.48550/arxiv.1706.03762");
  assert.equal(url("Semantic Scholar", "pmid", "123"), "https://api.semanticscholar.org/graph/v1/paper/PMID:123");
  assert.equal(url("OpenAlex", "isbn", "9780262033848"), undefined);
});

test("papers around another one", () => {
  const paper = { kind: "arxiv", value: "1706.03762" } as const;
  assert.match(
    scholarRelationRequest(paper, "references", 9)!.url,
    /\/graph\/v1\/paper\/ARXIV:1706\.03762\/references\?/,
  );
  assert.match(
    scholarRelationRequest(paper, "similar", 9)!.url,
    /\/recommendations\/v1\/papers\/forpaper\/ARXIV:1706\.03762\?/,
  );
  assert.equal(new URL(openAlexRelationRequest("W1", "citations", 9).url).searchParams.get("filter"), "cites:W1");
  assert.deepEqual(
    readReferences(
      JSON.stringify({ message: { reference: [{ DOI: "10.1/A" }, { unstructured: "x" }, { DOI: "10.1/a" }] } }),
    ),
    ["10.1/a"],
  );
  assert.deepEqual(
    readCiting(
      JSON.stringify([
        { citing: "omid:br/1 openalex:W1 doi:10.1/old", creation: "2019" },
        { citing: "omid:br/2 pmid:5" },
        { citing: "omid:br/3 doi:10.1/new", creation: "2025-09-26" },
      ]),
    ),
    ["10.1/new", "10.1/old"],
  );
  assert.equal(new URL(describeRequest(["10.1/a", "10.1/b"]).url).searchParams.get("filter"), "doi:10.1/a,doi:10.1/b");
});

const paper = (id: string, title: string, details: Partial<FoundPaper> = {}): FoundPaper => ({
  id,
  ids: [id],
  title,
  authors: [],
  ...details,
});

test("results of several services become one list", () => {
  const merged = mergeResults([
    [
      paper("doi:10.1/a", "Only at Crossref"),
      paper("doi:10.1/b", "Found by every service", { year: 2020, citations: 5 }),
    ],
    [
      paper("arxiv:2001.00001", "Found by every service", {
        year: 2019,
        venue: "arXiv",
        pdf: "https://arxiv.org/pdf/2001.00001",
      }),
    ],
    [paper("doi:10.1/b", "Found by Every Service.", { ids: ["doi:10.1/b", "openalex:W2"], citations: 9 })],
  ]);
  assert.deepEqual(
    merged.map(({ id }) => id),
    ["doi:10.1/b", "doi:10.1/a"],
  );
  assert.deepEqual(merged[0], {
    id: "doi:10.1/b",
    ids: ["doi:10.1/b", "arxiv:2001.00001", "openalex:W2"],
    title: "Found by every service",
    authors: [],
    year: 2020,
    venue: "arXiv",
    citations: 9,
    pdf: "https://arxiv.org/pdf/2001.00001",
  });
});

test("an entry can connect two others", () => {
  const merged = mergeResults([
    [paper("doi:10.1/a", "One title"), paper("arxiv:2001.00001", "Another title")],
    [paper("doi:10.1/a", "One title", { ids: ["doi:10.1/a", "arxiv:2001.00001"] })],
  ]);
  assert.equal(merged.length, 1);
});

test("different papers with the same short title stay apart", () => {
  assert.equal(mergeResults([[paper("doi:10.1/a", "Introduction")], [paper("doi:10.1/b", "Introduction")]]).length, 2);
  const title = "A title that is long enough";
  assert.equal(
    mergeResults([[paper("doi:10.1/a", title, { year: 1990 })], [paper("doi:10.1/b", title, { year: 2020 })]]).length,
    2,
  );
});

test("a paper with exactly the title that was searched comes first", () => {
  const lists = [[paper("doi:10.1/a", "Is attention all you need?"), paper("doi:10.1/b", "Attention is all you need")]];
  assert.equal(mergeResults(lists, "attention is all you need")[0]!.id, "doi:10.1/b");
});

test("what Claude and the user see", () => {
  const found = paper("doi:10.1/a", "A Title", {
    authors: ["Ashish Vaswani", "Noam Shazeer", "Parmar, Niki", "Jakob Uszkoreit", "Llion Jones"],
    year: 2017,
    venue: "NeurIPS",
    citations: 12,
    pdf: "https://example.org/a.pdf",
    abstract: "Short.",
  });
  assert.equal(shortAuthors(found.authors), "Vaswani, Shazeer, Parmar et al.");
  assert.equal(
    describePaper(found, "in the library"),
    "[doi:10.1/a] A Title\n  Vaswani, Shazeer, Parmar et al. · 2017 · NeurIPS · cited 12 times · free PDF · in the library\n  Short.",
  );
  assert.deepEqual(toCard(found, "Start here"), {
    id: "doi:10.1/a",
    title: "A Title",
    details: "Vaswani, Shazeer, Parmar et al. · 2017 · NeurIPS",
    citations: 12,
    isOpen: true,
    remark: "Start here",
  });
});

test("markup in titles", () => {
  assert.equal(plainText("H<sub>2</sub>O &#x2013; a &lt;b&gt; story"), "H2O – a <b> story");
  assert.equal(plainText(undefined), "");
});
