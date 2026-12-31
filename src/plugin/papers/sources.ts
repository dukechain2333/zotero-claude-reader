// The services that know about papers: how to ask each of them, and how to read
// what it answers. Pure functions, covered by unit tests. search.ts does the
// networking.

import { idOf, type Identifier, parseIdentifier } from "./identifiers.ts";

/** A paper as the services describe it. */
export interface FoundPaper {
  /** The best one of its identifiers. Claude and the cards use it to name the paper. */
  id: string;
  ids: string[];
  title: string;
  authors: string[];
  year?: number;
  /** Journal, conference or publisher. */
  venue?: string;
  abstract?: string;
  citations?: number;
  /** Address of a PDF that everybody can read. */
  pdf?: string;
}

export interface PaperQuery {
  text: string;
  author?: string;
  yearFrom?: number;
  yearTo?: number;
  limit: number;
}

export type Relation = "references" | "citations" | "similar";

export interface ServiceRequest {
  url: string;
  headers?: Record<string, string>;
}

export type ServiceName = "Crossref" | "arXiv" | "Europe PMC" | "OpenAlex" | "Semantic Scholar";

/** Loosely typed on purpose: a field that is missing must never break a search. */
type Json = any;

const CROSSREF = "https://api.crossref.org/works";
const ARXIV = "https://export.arxiv.org/api/query";
const EUROPE_PMC = "https://www.ebi.ac.uk/europepmc/webservices/rest/search";
const OPENALEX = "https://api.openalex.org/works";
const SCHOLAR = "https://api.semanticscholar.org";
const OPENCITATIONS = "https://api.opencitations.net/index/v2/citations";

const CROSSREF_FIELDS =
  "DOI,title,subtitle,author,issued,container-title,type,abstract,is-referenced-by-count,publisher,link";
const OPENALEX_FIELDS =
  "id,doi,ids,title,publication_year,authorships,primary_location,best_oa_location,cited_by_count,abstract_inverted_index";
const SCHOLAR_FIELDS = "title,authors,year,venue,externalIds,citationCount,openAccessPdf,abstract";

const withQuery = (url: string, query: Record<string, string | number | undefined>): string => {
  const parameters = new URLSearchParams();
  for (const [name, value] of Object.entries(query))
    if (value !== undefined && value !== "") parameters.set(name, String(value));
  return `${url}?${parameters}`;
};

/** "2019-2021", "2019-" or "-2021" */
const yearRange = ({ yearFrom, yearTo }: PaperQuery): string | undefined =>
  yearFrom || yearTo ? `${yearFrom ?? ""}-${yearTo ?? ""}` : undefined;

const openAlexHeaders = (key: string) => (key ? { headers: { Authorization: `Bearer ${key}` } } : {});
const scholarHeaders = (key: string) => (key ? { headers: { "x-api-key": key } } : {});

// Requests

export function searchRequest(service: ServiceName, query: PaperQuery, key = ""): ServiceRequest {
  const { text, author, yearFrom, yearTo, limit } = query;
  switch (service) {
    case "Crossref":
      return {
        url: withQuery(CROSSREF, {
          "query.bibliographic": text,
          "query.author": author,
          filter: [yearFrom && `from-pub-date:${yearFrom}`, yearTo && `until-pub-date:${yearTo}`]
            .filter(Boolean)
            .join(","),
          rows: limit,
          select: CROSSREF_FIELDS,
        }),
      };
    case "arXiv":
      return { url: withQuery(ARXIV, { search_query: arxivQuery(query), sortBy: "relevance", max_results: limit }) };
    case "Europe PMC":
      return {
        url: withQuery(EUROPE_PMC, {
          query: [
            `(${text.replace(/[():"]/g, " ").trim()})`,
            author && `AUTH:"${author.replaceAll('"', "")}"`,
            (yearFrom || yearTo) && `PUB_YEAR:[${yearFrom ?? 1500} TO ${yearTo ?? 3000}]`,
          ]
            .filter(Boolean)
            .join(" AND "),
          format: "json",
          resultType: "core",
          pageSize: limit,
        }),
      };
    case "OpenAlex":
      return {
        url: withQuery(OPENALEX, {
          search: text,
          filter: [
            yearRange(query) && `publication_year:${yearRange(query)}`,
            author && `raw_author_name.search:${author.replace(/[,|:]/g, " ")}`,
          ]
            .filter(Boolean)
            .join(","),
          "per-page": limit,
          select: OPENALEX_FIELDS,
        }),
        ...openAlexHeaders(key),
      };
    case "Semantic Scholar":
      return {
        url: withQuery(`${SCHOLAR}/graph/v1/paper/search`, {
          query: [text, author].filter(Boolean).join(" "),
          year: yearRange(query),
          limit,
          fields: SCHOLAR_FIELDS,
        }),
        ...scholarHeaders(key),
      };
  }
}

const STOP_WORDS = new Set(
  (
    "a an and are as at be by can do does for from how in into is it its of on or that the their this to using via " +
    "was what when where which with"
  ).split(" "),
);

/** arXiv wants to know for each word where to look for it. */
function arxivQuery({ text, author, yearFrom, yearTo }: PaperQuery): string {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) ?? [];
  const terms = words.filter((word) => !STOP_WORDS.has(word)).slice(0, 8);
  const all = (terms.length ? terms : words).map((word) => `all:${word}`).join(" AND ");
  const parts = [words.length > 3 ? `(ti:"${words.join(" ")}" OR (${all}))` : `(${all})`];
  if (author) parts.push(`au:"${author.replaceAll('"', "")}"`);
  if (yearFrom || yearTo) parts.push(`submittedDate:[${yearFrom ?? 1990}01010000 TO ${yearTo ?? 2100}12312359]`);
  return parts.join(" AND ");
}

/** Asks for one paper by its identifier. Null if the service does not know that kind of identifier. */
export function lookupRequest(service: ServiceName, { kind, value }: Identifier, key = ""): ServiceRequest | null {
  switch (service) {
    case "Crossref":
      return kind === "doi" ? { url: `${CROSSREF}/${encodeURIComponent(value)}` } : null;
    case "arXiv":
      return kind === "arxiv" ? { url: withQuery(ARXIV, { id_list: value, max_results: 1 }) } : null;
    case "Europe PMC":
      return kind === "pmid"
        ? { url: withQuery(EUROPE_PMC, { query: `ext_id:${value} src:med`, format: "json", resultType: "core" }) }
        : null;
    case "OpenAlex": {
      const name = openAlexName({ kind, value });
      return name
        ? { url: withQuery(`${OPENALEX}/${name}`, { select: OPENALEX_FIELDS }), ...openAlexHeaders(key) }
        : null;
    }
    case "Semantic Scholar": {
      const name = scholarName({ kind, value });
      return name
        ? { url: withQuery(`${SCHOLAR}/graph/v1/paper/${name}`, { fields: SCHOLAR_FIELDS }), ...scholarHeaders(key) }
        : null;
    }
  }
}

function openAlexName({ kind, value }: Identifier): string | null {
  if (kind === "openalex") return value;
  if (kind === "doi") return `doi:${encodeURIComponent(value)}`;
  if (kind === "arxiv") return `doi:10.48550/arxiv.${encodeURIComponent(value)}`;
  return kind === "pmid" ? `pmid:${value}` : null;
}

function scholarName({ kind, value }: Identifier): string | null {
  if (kind === "s2") return value;
  if (kind === "doi") return `DOI:${encodeURIComponent(value)}`;
  if (kind === "arxiv") return `ARXIV:${encodeURIComponent(value)}`;
  return kind === "pmid" ? `PMID:${value}` : null;
}

/** Asks Semantic Scholar for the papers around another one. */
export function scholarRelationRequest(
  paper: Identifier,
  relation: Relation,
  limit: number,
  key = "",
): ServiceRequest | null {
  const name = scholarName(paper);
  if (!name) return null;
  const url =
    relation === "similar"
      ? `${SCHOLAR}/recommendations/v1/papers/forpaper/${name}`
      : `${SCHOLAR}/graph/v1/paper/${name}/${relation}`;
  return { url: withQuery(url, { fields: SCHOLAR_FIELDS, limit }), ...scholarHeaders(key) };
}

/** The same for OpenAlex, which wants its own id of the paper. */
export function openAlexRelationRequest(work: string, relation: Relation, limit: number, key = ""): ServiceRequest {
  const filters = { references: "cited_by", citations: "cites", similar: "related_to" };
  return {
    url: withQuery(OPENALEX, {
      filter: `${filters[relation]}:${work}`,
      sort: relation === "similar" ? undefined : "cited_by_count:desc",
      "per-page": limit,
      select: OPENALEX_FIELDS,
    }),
    ...openAlexHeaders(key),
  };
}

export const citingRequest = (doi: string): ServiceRequest => ({ url: `${OPENCITATIONS}/doi:${doi}` });

/** Describes several papers of which only the DOI is known. */
export const describeRequest = (dois: string[]): ServiceRequest => ({
  url: withQuery(CROSSREF, {
    filter: dois.map((doi) => `doi:${doi}`).join(","),
    rows: dois.length,
    select: CROSSREF_FIELDS,
  }),
});

// Answers

/** Reads what a service has answered, whether it is one paper or many. */
export function readAnswer(service: ServiceName, body: string, parser: DOMParser): FoundPaper[] {
  if (service === "arXiv") {
    return [...parser.parseFromString(body, "text/xml").getElementsByTagName("entry")].map(readArxiv).filter(isPaper);
  }
  const json: Json = JSON.parse(body);
  switch (service) {
    case "Crossref":
      return (json.message?.items ?? [json.message])
        .filter((work: Json) => work && !NOT_PAPERS.has(work.type))
        .map(readCrossref)
        .filter(isPaper);
    case "Europe PMC":
      return (json.resultList?.result ?? []).map(readEuropePMC).filter(isPaper);
    case "OpenAlex":
      return (json.results ?? [json]).map(readOpenAlex).filter(isPaper);
    case "Semantic Scholar":
      return (json.data ?? json.recommendedPapers ?? [json])
        .map((entry: Json) => readScholar(entry.citedPaper ?? entry.citingPaper ?? entry))
        .filter(isPaper);
  }
}

const isPaper = (paper: FoundPaper | null): paper is FoundPaper => paper !== null;

/** What Crossref has besides papers and books. */
const NOT_PAPERS = new Set(["component", "peer-review", "grant", "journal", "journal-issue", "journal-volume"]);

/** The kinds of identifiers in the order in which they are preferred. */
const ID_ORDER = ["doi", "arxiv", "pmid", "isbn", "openalex", "s2", "url"];

export function sortIds(ids: string[]): string[] {
  const rank = (id: string) => ID_ORDER.indexOf(id.slice(0, id.indexOf(":")));
  return [...new Set(ids)].sort((a, b) => rank(a) - rank(b));
}

type Details = Omit<FoundPaper, "id" | "ids" | "title" | "authors">;

function makePaper(
  identifiers: (string | undefined | null)[],
  title: unknown,
  authors: unknown[],
  details: { [name in keyof Details]: Details[name] | null },
): FoundPaper | null {
  const ids = sortIds(identifiers.flatMap((text) => (text && parseIdentifier(text)) || []).map(idOf));
  const name = plainText(title);
  if (!ids.length || !name) return null;
  const known = Object.entries(details).filter(([, value]) => value !== undefined && value !== null && value !== "");
  const arxiv = ids.find((id) => id.startsWith("arxiv:"));
  return {
    id: ids[0]!,
    ids,
    title: name,
    authors: authors.map(plainText).filter(Boolean),
    ...(arxiv ? { pdf: arxiv.replace("arxiv:", "https://arxiv.org/pdf/") } : {}),
    ...(Object.fromEntries(known) as Details),
  };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Titles and abstracts can have HTML or JATS markup in them. */
export function plainText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/<(?:jats:)?(?:title|h\d)[^>]*>\s*(?:abstract|summary)\s*<\/[^>]*>/gi, "")
    .replace(/<\/?(?:jats:)?(?:i|b|em|strong|su[bp]|sc|italic|bold|span)\b[^>]*>/gi, "")
    .replace(/<\/?[a-z][^>]*>/gi, " ")
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (entity, decimal, hex, name) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? entity;
      const code = decimal ? Number(decimal) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    })
    .replace(/\s+/g, " ")
    .replace(/ ([,.;:)])/g, "$1")
    .trim();
}

const fullName = (given: unknown, family: unknown) => [given, family].filter(Boolean).join(" ");

function readCrossref(work: Json): FoundPaper | null {
  const title = [work.title?.[0], work.subtitle?.[0]].filter(Boolean).join(": ");
  return makePaper(
    [`doi:${work.DOI}`],
    title,
    (work.author ?? []).map((author: Json) => author.name ?? fullName(author.given, author.family)),
    {
      year: work.issued?.["date-parts"]?.[0]?.[0],
      venue: plainText(work["container-title"]?.[0]) || work.publisher,
      abstract: plainText(work.abstract),
      citations: work["is-referenced-by-count"],
    },
  );
}

/** The DOIs in the list of references that a publisher has given to Crossref. */
export function readReferences(body: string): string[] {
  const references: Json[] = JSON.parse(body).message?.reference ?? [];
  return [...new Set(references.map(({ DOI: doi }) => doi?.toLowerCase()).filter(Boolean))];
}

/** The DOIs of the papers that cite another one, newest first. */
export function readCiting(body: string): string[] {
  const citations: Json[] = JSON.parse(body);
  const dois = citations
    .toSorted((a, b) => String(b.creation ?? "").localeCompare(String(a.creation ?? "")))
    .map(({ citing }) => /(?:^|\s)doi:(\S+)/.exec(citing ?? "")?.[1]?.toLowerCase())
    .filter((doi) => doi !== undefined);
  return [...new Set(dois)];
}

const MAX_JOURNAL_LENGTH = 80;

function readArxiv(entry: Element): FoundPaper | null {
  const text = (name: string) => entry.getElementsByTagName(name)[0]?.textContent ?? "";
  const address = text("id");
  if (parseIdentifier(address)?.kind !== "arxiv") return null;
  const doi = text("arxiv:doi");
  const journal = plainText(text("arxiv:journal_ref"));
  return makePaper(
    [address, doi && `doi:${doi}`],
    text("title"),
    [...entry.getElementsByTagName("name")].map((name) => name.textContent),
    {
      year: Number(text("published").slice(0, 4)) || undefined,
      // Some authors enter the whole reference here.
      venue: journal && journal.length <= MAX_JOURNAL_LENGTH ? journal : "arXiv",
      abstract: plainText(text("summary")),
    },
  );
}

function readEuropePMC(result: Json): FoundPaper | null {
  const files: Json[] = result.fullTextUrlList?.fullTextUrl ?? [];
  const isFree = ({ availabilityCode }: Json) => availabilityCode === "OA" || availabilityCode === "F";
  const authors: Json[] = result.authorList?.author ?? [];
  return makePaper(
    [result.doi && `doi:${result.doi}`, result.pmid && `pmid:${result.pmid}`],
    plainText(result.title).replace(/\.$/, ""),
    authors.map((author) => author.collectiveName ?? (fullName(author.firstName, author.lastName) || author.fullName)),
    {
      year: Number(result.pubYear) || undefined,
      venue: result.journalInfo?.journal?.title ?? result.bookOrReportDetails?.publisher,
      abstract: plainText(result.abstractText),
      citations: result.citedByCount,
      pdf: files.find((file) => file.documentStyle === "pdf" && isFree(file))?.url,
    },
  );
}

function readOpenAlex(work: Json): FoundPaper | null {
  const { ids = {}, best_oa_location: open, primary_location: place } = work;
  const authors: Json[] = work.authorships ?? [];
  return makePaper(
    [work.doi, ids.pmid, work.id],
    work.title,
    authors.map(({ author }) => author?.display_name),
    {
      year: work.publication_year,
      venue: place?.source?.display_name,
      abstract: fromIndex(work.abstract_inverted_index),
      citations: work.cited_by_count,
      pdf: open?.pdf_url,
    },
  );
}

/** OpenAlex says for each word of an abstract where it is. */
function fromIndex(index: Record<string, number[]> | null | undefined): string {
  const words: string[] = [];
  for (const [word, positions] of Object.entries(index ?? {})) for (const position of positions) words[position] = word;
  return words.filter(Boolean).join(" ");
}

function readScholar(paper: Json): FoundPaper | null {
  const { externalIds: ids = {}, openAccessPdf: open } = paper;
  const arxiv = ids?.ArXiv;
  const authors: Json[] = paper.authors ?? [];
  return makePaper(
    [
      ids?.DOI && `doi:${ids.DOI}`,
      arxiv && `arxiv:${arxiv}`,
      ids?.PubMed && `pmid:${ids.PubMed}`,
      paper.paperId && `s2:${paper.paperId}`,
    ],
    paper.title,
    authors.map(({ name }) => name),
    {
      year: paper.year,
      venue: paper.venue,
      abstract: paper.abstract,
      citations: paper.citationCount,
      pdf: arxiv ? undefined : open?.url,
    },
  );
}
