// Addresses that the plugin can open, and those of papers.

/** What an address such as zotero://open-pdf/library/items/ABCD2345?page=3 leads to. */
export interface LibraryLink {
  kind: "item" | "collection";
  key: string;
  /** Missing for the user's own library. */
  groupID?: number;
  /** Opens the file instead of showing the item in the library. */
  isFile: boolean;
  /** Counts from 1. */
  page?: number;
}

const LIBRARY_LINK =
  /^zotero:\/\/(select|open-pdf|open)\/(?:library|groups\/(\d+))\/(item|collection)s\/([0-9A-Z]{8})(?:\?page=(\d+))?$/;

/** Null if the address leads to something else. */
export function parseLibraryLink(url: string): LibraryLink | null {
  const [, action, groupID, kind, key, page] = LIBRARY_LINK.exec(url) ?? [];
  if (!key) return null;
  return {
    kind: kind as LibraryLink["kind"],
    key,
    isFile: action !== "select" && kind === "item",
    ...(groupID ? { groupID: Number(groupID) } : {}),
    ...(page ? { page: Number(page) } : {}),
  };
}

/** Whether a link that Claude has written can be opened. */
export const isSafeLink = (url: string): boolean => /^https?:\/\//i.test(url) || parseLibraryLink(url) !== null;

const PAGES: Record<string, (value: string) => string> = {
  // Old DOIs can have characters such as "<" and "#" in them.
  doi: (value) => `https://doi.org/${encodeURI(value).replace(/[?#]/g, encodeURIComponent)}`,
  arxiv: (value) => `https://arxiv.org/abs/${value}`,
  pmid: (value) => `https://pubmed.ncbi.nlm.nih.gov/${value}/`,
  isbn: (value) => `https://www.worldcat.org/isbn/${value}`,
  openalex: (value) => `https://openalex.org/${value}`,
  s2: (value) => `https://www.semanticscholar.org/paper/${value}`,
  url: (value) => value,
};

/** The web page of a paper with an id such as "doi:10.1000/182". Empty if there is none. */
export function pageOfPaper(id: string): string {
  const [, kind = "", value = ""] = /^(\w+):(.+)$/s.exec(id) ?? [];
  const url = PAGES[kind]?.(value) ?? "";
  return /^https?:\/\//i.test(url) ? url : "";
}
