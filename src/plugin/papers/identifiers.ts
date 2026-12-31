// Recognizes the identifiers of papers and writes each of them in one way, so
// that the same paper from two places can be told to be the same. Pure
// functions, covered by unit tests.

export type IdentifierKind = "doi" | "arxiv" | "pmid" | "isbn" | "openalex" | "s2" | "url";

export interface Identifier {
  kind: IdentifierKind;
  value: string;
}

/** For example "doi:10.1000/182". Every search result and every card has one of these. */
export const idOf = ({ kind, value }: Identifier): string => `${kind}:${value}`;

const ARXIV_ID = String.raw`(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?/\d{7})(?:v\d+)?`;
const ARXIV = [
  new RegExp(String.raw`arxiv\.org/(?:abs|pdf|html|e-print)/(${ARXIV_ID})`, "i"),
  new RegExp(String.raw`^arxiv\s*:\s*(${ARXIV_ID})`, "i"),
  new RegExp(String.raw`10\.48550/arxiv\.(${ARXIV_ID})`, "i"),
  new RegExp(String.raw`^(${ARXIV_ID})$`),
];
const DOI = /\b10\.\d{4,9}(?:\.\d+)*\/[^\s"<>]+/;
/** What publishers add to a DOI in the address of a page. */
const PAGE_SUFFIX =
  /(?:\/(?:full(?:text)?|abstract|pdf|epdf|epub|meta|summary|html|references|figures|tables))+$|\.(?:pdf|full|html?)$/i;
const PREFIXED = /^(doi|arxiv|pmid|isbn|openalex|s2|url)\s*:\s*(\S.*)$/i;
const WEB_ADDRESS = /^https?:\/\/\S+$/i;

/** Finds the identifier in what a user, Claude or a search service has written. Null if there is none. */
export function parseIdentifier(input: string): Identifier | null {
  const text = input.trim().replace(/^[<"“'(\[]+|[>"”')\]]+$/g, "");
  const [, prefix, rest] = PREFIXED.exec(text) ?? [];
  if (prefix && rest) {
    const kind = prefix.toLowerCase() as IdentifierKind;
    if (kind === "s2" || kind === "openalex") return { kind, value: rest };
    if (kind === "url") return WEB_ADDRESS.test(rest) ? { kind, value: rest } : null;
    if (kind === "pmid") return /^\d+$/.test(rest) ? { kind, value: rest } : null;
    if (kind === "isbn") return isbn(rest);
  }
  for (const pattern of ARXIV) {
    const match = pattern.exec(text);
    if (match) return { kind: "arxiv", value: match[1]!.replace(/v\d+$/, "") };
  }
  const doi = findDOI(text);
  if (doi) return { kind: "doi", value: doi };
  const [, article] = /\bnature\.com\/articles\/([\w.-]+)/i.exec(text) ?? [];
  if (article && /^[sn]?\d|^nature/.test(article)) {
    return { kind: "doi", value: `10.1038/${article.replace(PAGE_SUFFIX, "").toLowerCase()}` };
  }
  const [, pmid] =
    /pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)|ncbi\.nlm\.nih\.gov\/pubmed\/(\d+)/.exec(text)?.filter(Boolean) ?? [];
  if (pmid) return { kind: "pmid", value: pmid };
  const [, work] = /openalex\.org\/(?:works\/)?(W\d+)/i.exec(text) ?? [];
  if (work) return { kind: "openalex", value: work.toUpperCase() };
  const [, scholar] = /semanticscholar\.org\/paper\/(?:[^/]+\/)?([0-9a-f]{40})/i.exec(text) ?? [];
  if (scholar) return { kind: "s2", value: scholar.toLowerCase() };
  if (WEB_ADDRESS.test(text)) return { kind: "url", value: text };
  return isbn(text);
}

/** A DOI without what comes before and after it, in lower case because its case does not matter. */
export function findDOI(input: string): string | null {
  let text = input;
  if (/^https?:/i.test(text) || /%2f/i.test(text)) {
    try {
      text = decodeURIComponent(text);
    } catch {
      // Not every percent sign is an escape.
    }
    text = text.replace(/[?#&].*$/, "");
  }
  const match = DOI.exec(text);
  if (!match) return null;
  let doi = match[0].replace(PAGE_SUFFIX, "").replace(/[.,;:'’”]+$/, "");
  // The end of a sentence in parentheses. Some DOIs have parentheses of their own.
  while (/[)\]}]$/.test(doi) && !isBalanced(doi)) doi = doi.slice(0, -1).replace(/[.,;:]+$/, "");
  return doi.toLowerCase();
}

function isBalanced(text: string): boolean {
  const count = (characters: RegExp) => text.match(characters)?.length ?? 0;
  return count(/[([{]/g) >= count(/[)\]}]/g);
}

function isbn(text: string): Identifier | null {
  const digits = text
    .replace(/^isbn(?:-1[03])?\s*:?\s*/i, "")
    .replace(/[\s-‐-―]/g, "")
    .toUpperCase();
  if (/^\d{9}[\dX]$/.test(digits)) {
    const sum = [...digits].reduce(
      (total, digit, index) => total + (digit === "X" ? 10 : Number(digit)) * (10 - index),
      0,
    );
    return sum % 11 === 0 ? { kind: "isbn", value: toISBN13(digits) } : null;
  }
  if (!/^97[89]\d{10}$/.test(digits)) return null;
  return checkDigit(digits) === digits.at(-1) ? { kind: "isbn", value: digits } : null;
}

const toISBN13 = (isbn10: string) => {
  const start = `978${isbn10.slice(0, 9)}`;
  return start + checkDigit(start);
};

function checkDigit(digits: string): string {
  const sum = [...digits.slice(0, 12)].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return String((10 - (sum % 10)) % 10);
}

/** A title without anything that differs from one database to the next. */
export function normalizeTitle(title: string): string {
  return title
    .replace(/<[^>]*>/g, "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

export interface ItemFields {
  title?: string;
  DOI?: string;
  url?: string;
  ISBN?: string;
  extra?: string;
  archiveID?: string;
}

/** Everything that identifies an item in the library, for looking it up. */
export function identifiersOf({ DOI: doi, url, ISBN, extra, archiveID }: ItemFields): string[] {
  const found = new Set<string>();
  const add = (text: string | undefined, kinds: IdentifierKind[]) => {
    const identifier = text ? parseIdentifier(text) : null;
    if (identifier && kinds.includes(identifier.kind)) found.add(idOf(identifier));
  };
  add(doi, ["doi", "arxiv"]);
  add(archiveID, ["arxiv"]);
  add(url, ["doi", "arxiv", "pmid"]);
  for (const part of ISBN?.split(/[\s,;]+(?=\d)/) ?? []) add(`isbn:${part}`, ["isbn"]);
  // Zotero keeps what an item type has no field for in lines such as "PMID: 123".
  for (const line of extra?.split("\n") ?? []) {
    if (/^\s*(?:doi|arxiv|pmid|isbn)\s*:/i.test(line))
      add(line.replace(/\s*\[[^\]]*\]\s*$/, ""), ["doi", "arxiv", "pmid", "isbn"]);
  }
  return [...found];
}
