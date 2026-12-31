// What the library says about its items, in the form in which Claude searches
// and reads it. Pure functions, covered by unit tests. read.ts gets the facts
// from Zotero.

import { plural } from "../../shared/format.ts";

export interface ItemFacts {
  /** How Claude names the item: its key, or "groups/123/ABCD2345" in a group library. */
  ref: string;
  /** Zotero's name of the type, for example "journalArticle" or "note". */
  type: string;
  title: string;
  creators: string[];
  /** Such as "2017-06-12", "2017-06" or "2017". */
  date: string;
  publication: string;
  doi: string;
  hasAbstract: boolean;
  tags: string[];
  /** Paths, for example "Transformers/Vision". */
  collections: string[];
  /** Kinds of the files, for example "PDF". */
  files: string[];
  noteCount: number;
  /** Key and title of the document that a note, a file or an annotation belongs to. */
  parent?: string;
  /** In UTC, for example "2026-01-31 12:00:00". */
  added: string;
  modified: string;
}

/** What an item can lack. */
export const GAPS = {
  file: ({ files }) => !files.length,
  pdf: ({ files }) => !files.includes("PDF"),
  abstract: ({ hasAbstract }) => !hasAbstract,
  doi: ({ doi }) => !doi,
  date: ({ date }) => !date,
  author: ({ creators }) => !creators.length,
  publication: ({ publication }) => !publication,
  tags: ({ tags }) => !tags.length,
  collection: ({ collections }) => !collections.length,
  notes: ({ noteCount }) => !noteCount,
} satisfies Record<string, (facts: ItemFacts) => boolean>;

export type Gap = keyof typeof GAPS;

/** The names are those of the tool's input. An item has to meet all conditions. */
export interface ItemFilter {
  title?: string;
  author?: string;
  publication?: string;
  type?: string;
  year_from?: number;
  year_to?: number;
  tags?: string[];
  without_tags?: string[];
  missing?: Gap[];
  added_after?: string;
  modified_after?: string;
}

/** Makes "Müller" and "muller" the same. */
export const fold = (text: string): string => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

const contains = (text: string, part: string | undefined) => !part || fold(text).includes(fold(part.trim()));

export function matches(facts: ItemFacts, filter: ItemFilter): boolean {
  const year = Number(facts.date.slice(0, 4));
  // Tags that differ only in case are still different tags in Zotero, and Claude may want to tidy them up.
  const has = (tag: string) => facts.tags.includes(tag);
  return (
    contains(facts.title, filter.title) &&
    (!filter.author || facts.creators.some((name) => contains(name, filter.author))) &&
    contains(facts.publication, filter.publication) &&
    (!filter.type || fold(facts.type) === fold(filter.type)) &&
    (!filter.year_from || year >= filter.year_from) &&
    (!filter.year_to || (year > 0 && year <= filter.year_to)) &&
    (filter.tags ?? []).every(has) &&
    !(filter.without_tags ?? []).some(has) &&
    (filter.missing ?? []).every((gap) => GAPS[gap](facts)) &&
    (!filter.added_after || facts.added >= filter.added_after) &&
    (!filter.modified_after || facts.modified >= filter.modified_after)
  );
}

export const ORDERS = {
  added: (a, b) => b.added.localeCompare(a.added),
  modified: (a, b) => b.modified.localeCompare(a.modified),
  date: (a, b) => b.date.localeCompare(a.date),
  title: (a, b) => a.title.localeCompare(b.title),
  author: (a, b) => (a.creators[0] ?? "").localeCompare(b.creators[0] ?? "") || b.date.localeCompare(a.date),
} satisfies Record<string, (a: ItemFacts, b: ItemFacts) => number>;

export type Order = keyof typeof ORDERS;

/** The user's items by how many of the words they contain, for a search in which none contains all of them. */
export function rankByWords(found: number[][]): number[] {
  const counts = new Map<number, number>();
  for (const id of found.flat()) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].sort(([, a], [, b]) => b - a).map(([id]) => id);
}

const MAX_NAMES = 3;
/** Types that cannot have files. */
const PARTS = ["note", "attachment", "annotation"];

/** One line for one item. */
export function describeFacts(facts: ItemFacts): string {
  const { ref, type, title, creators, date, publication, tags, collections, files, noteCount, parent } = facts;
  const names = creators.length > MAX_NAMES + 1 ? [...creators.slice(0, MAX_NAMES), "et al."] : creators;
  const parts = [
    names.join(", "),
    date.slice(0, 4),
    publication ? `${type} in ${publication}` : type,
    files.join(" + ") || (PARTS.includes(type) ? "" : "no file"),
    parent ? `belongs to ${parent}` : "",
    noteCount ? plural(noteCount, "note") : "",
    tags.length ? `tags: ${tags.join(", ")}` : "",
    collections.length ? `in: ${collections.join(", ")}` : "",
  ];
  return `[${ref}] ${title || "(no title)"} · ${parts.filter(Boolean).join(" · ")}`;
}

export interface CollectionNode {
  key: string;
  name: string;
  parentKey: string | null;
  /** Items right in the collection, without those in the ones below it. */
  count: number;
}

/** The collections as an indented list. Leaves out the deeper levels if there are too many. */
export function describeCollections(nodes: CollectionNode[], limit: number): string {
  const lines: { text: string; level: number }[] = [];
  const visit = (parent: string | null, level: number) => {
    const children = nodes.filter(({ parentKey }) => parentKey === parent).sort((a, b) => a.name.localeCompare(b.name));
    for (const { key, name, count } of children) {
      lines.push({ text: `${"  ".repeat(level)}- ${name} [${key}], ${plural(count, "item")}`, level });
      visit(key, level + 1);
    }
  };
  visit(null, 0);
  let deepest = Math.max(0, ...lines.map(({ level }) => level));
  while (deepest > 0 && lines.filter(({ level }) => level <= deepest).length > limit) deepest--;
  const shown = lines.filter(({ level }) => level <= deepest).slice(0, limit);
  const rest = lines.length - shown.length;
  return [...shown.map(({ text }) => text), ...(rest ? [`(and ${plural(rest, "more collection")})`] : [])].join("\n");
}

const KEY = "[23456789ABCDEFGHIJKLMNPQRSTUVWXYZ]{8}";
const REF = new RegExp(
  String.raw`^(?:zotero://[a-z-]+/|item:)?(?:library/|groups/(\d+)/)?(?:(?:items|collections)/)?(${KEY})(?:[/?#].*)?$`,
);

export interface ObjectRef {
  /** Missing for the user's own library. */
  groupID?: number;
  key: string;
}

/** Reads the name of an item or a collection, also from one of Zotero's links to it. */
export function parseRef(text: string): ObjectRef | null {
  const [, groupID, key] = REF.exec(text.trim()) ?? [];
  if (!key) return null;
  return groupID ? { groupID: Number(groupID), key } : { key };
}

export const formatRef = ({ groupID, key }: ObjectRef): string => (groupID ? `groups/${groupID}/${key}` : key);
