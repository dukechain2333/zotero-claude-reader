// Finds and describes what is in the user's libraries. changes.ts changes it.

import { plural } from "../../shared/format.ts";
import type { PaperRef } from "../../shared/types.ts";
import type { Place } from "../conversations/tools.ts";
import { htmlToMarkdown } from "../notes/html-markdown.ts";
import {
  type CollectionNode,
  describeCollections,
  describeFacts,
  fold,
  formatRef,
  type ItemFacts,
  type ItemFilter,
  matches,
  type Order,
  ORDERS,
  parseRef,
  rankByWords,
} from "./facts.ts";

/** Libraries that the user can manage. Feeds are not among them. */
export const allLibraries = (): any[] =>
  Zotero.Libraries.getAll().filter(({ libraryType }: any) => libraryType === "user" || libraryType === "group");

export async function loadLibrary(libraryID: number): Promise<any> {
  const library = Zotero.Libraries.get(libraryID);
  if (!library) throw new Error("This library is not in Zotero any more.");
  await library.waitForDataLoad("item");
  return library;
}

/** The library with a name, or the one that is used if there is no name. */
export async function findLibrary(name: unknown, fallback: number): Promise<any> {
  if (name === undefined || name === "") return loadLibrary(fallback);
  const wanted = fold(String(name)).trim();
  const libraries = allLibraries();
  const found = libraries.find(
    (library) =>
      fold(library.name) === wanted || wanted === (library.isGroup ? `groups/${library.groupID}` : "library"),
  );
  if (!found)
    throw new Error(`There is no library called “${name}”. There are: ${libraries.map((l) => l.name).join(", ")}.`);
  return loadLibrary(found.libraryID);
}

/** How Claude names an item or a collection. */
export function refOf({ libraryID, key }: { libraryID: number; key: string }): string {
  const { isGroup, groupID } = Zotero.Libraries.get(libraryID);
  return formatRef(isGroup ? { groupID, key } : { key });
}

/** The library and the key that a name stands for. Null if it is not such a name. */
function locate(text: unknown): { libraryID: number; key: string } | null {
  const ref = parseRef(String(text ?? ""));
  if (!ref) return null;
  const libraryID = ref.groupID ? Zotero.Groups.getLibraryIDFromGroupID(ref.groupID) : Zotero.Libraries.userLibraryID;
  return libraryID ? { libraryID, key: ref.key } : null;
}

export async function findItem(text: unknown): Promise<any> {
  const place = locate(text);
  if (place) await loadLibrary(place.libraryID);
  const item = place && Zotero.Items.getByLibraryAndKey(place.libraryID, place.key);
  if (!item) throw new Error(`There is no item “${text}”. Use the keys in brackets that search_library returns.`);
  return item;
}

export async function findItems(refs: unknown): Promise<any[]> {
  const list = Array.isArray(refs) ? refs : [refs];
  if (!list.length || list[0] === undefined) throw new Error("Say which items you mean.");
  return [...new Set(await Promise.all(list.map(findItem)))];
}

/** "Transformers/Vision" */
export function collectionPath(collection: any): string {
  const names = [collection.name];
  for (let parent = parentOf(collection); parent; parent = parentOf(parent)) names.unshift(parent.name);
  return names.join("/");
}

const parentOf = (collection: any) => (collection.parentID ? Zotero.Collections.get(collection.parentID) : null);

/** Collections to name when there is none like the one that Claude wanted. */
const MAX_CANDIDATES = 100;

/** Finds a collection by its key, its path or its name. Collections in the trash are only found by their key. */
export async function findCollection(ref: unknown, libraryID: number): Promise<any> {
  const text = String(ref ?? "").trim();
  const place = locate(text);
  if (place) await loadLibrary(place.libraryID);
  const byKey = place && Zotero.Collections.getByLibraryAndKey(place.libraryID, place.key);
  if (byKey) return byKey;
  await loadLibrary(libraryID);
  const all: any[] = Zotero.Collections.getByLibrary(libraryID, true).filter(({ deleted }: any) => !deleted);
  const wanted = fold(text.replace(/^\/|\/$/g, ""));
  const byPath = all.filter((collection) => fold(collectionPath(collection)) === wanted);
  const found = byPath.length ? byPath : all.filter(({ name }) => fold(name) === wanted);
  if (found.length === 1) return found[0];
  if (found.length) {
    const candidates = found.map((collection) => `${collectionPath(collection)} [${refOf(collection)}]`).join(", ");
    throw new Error(`There are several collections called “${text}”: ${candidates}. Use the key.`);
  }
  const paths = all.map(collectionPath).sort();
  const rest = paths.length - MAX_CANDIDATES;
  const existing = paths.slice(0, MAX_CANDIDATES).join(", ") + (rest > 0 ? `, and ${rest} more` : "");
  throw new Error(`There is no collection “${text}”. ${existing ? `There are: ${existing}.` : "There are none yet."}`);
}

/** A collection, or the library itself, as the place for something new. */
export const placeAt = (libraryID: number, collection?: any): Place =>
  collection
    ? { libraryID: collection.libraryID, collection: collection.key, name: collectionPath(collection) }
    : { libraryID, name: Zotero.Libraries.get(libraryID).name };

/** The collections of a library, without those in the trash. */
export function collectionsOf(libraryID: number): any[] {
  return Zotero.Collections.getByLibrary(libraryID, true).filter(({ deleted }: any) => !deleted);
}

const FILE_KINDS: Record<string, string> = { pdf: "PDF", epub: "EPUB", snapshot: "snapshot" };

export const titleOf = (item: any): string =>
  (item.isNote() ? item.getNoteTitle() : item.getDisplayTitle()) || "Untitled";

const childrenOf = (item: any): { files: any[]; notes: any[] } => ({
  files: item.isRegularItem() ? Zotero.Items.get(item.getAttachments()) : item.isAttachment() ? [item] : [],
  notes: item.isRegularItem() ? Zotero.Items.get(item.getNotes()) : [],
});

function describeFile(file: any): string {
  if (!file.isFileAttachment()) return "link";
  return FILE_KINDS[file.attachmentReaderType] ?? (file.attachmentContentType || "file");
}

export function factsOf(item: any): ItemFacts {
  const { files, notes } = childrenOf(item);
  const collections: any[] = Zotero.Collections.get(item.getCollections());
  const { topLevelItem } = item;
  return {
    ref: refOf(item),
    type: item.itemType,
    title: titleOf(item),
    creators: item.isRegularItem() ? item.getCreators().map(creatorName) : [],
    date: readDate(item.getField("date", true, true)),
    publication: item.getField("publicationTitle", false, true) || item.getField("repository"),
    doi: item.getField("DOI"),
    hasAbstract: Boolean(item.getField("abstractNote")),
    tags: item.getTags().map(({ tag }: { tag: string }) => tag),
    collections: collections.filter((collection) => collection && !collection.deleted).map(collectionPath),
    files: files.filter((file) => file.isFileAttachment()).map(describeFile),
    noteCount: notes.length,
    ...(topLevelItem === item ? {} : { parent: `[${refOf(topLevelItem)}] ${titleOf(topLevelItem)}` }),
    added: item.dateAdded,
    modified: item.dateModified,
  };
}

const creatorName = ({ firstName, lastName }: any): string => [firstName, lastName].filter(Boolean).join(" ");

/** Zotero keeps "2021-08-00 2021-08" for a month, and only the text if it cannot read the date. */
const readDate = (value: string): string => /^\d{4}(?:-(?!00)\d\d){0,2}/.exec(value)?.[0] ?? value;

export interface Search extends ItemFilter {
  query?: string;
  /** "everything" also looks in notes, annotations and the text of files. */
  scope?: "fields" | "everything";
  collection?: string;
  saved_search?: string;
  in_trash?: boolean;
  sort?: Order;
  limit?: number;
  offset?: number;
}

export interface SearchResult {
  items: any[];
  total: number;
  /** No item had all of the words, so these only have some of them. */
  isPartial: boolean;
}

/** Finds items, best first if there is a query, and otherwise the newest first. */
export async function searchLibrary(library: any, search: Search): Promise<SearchResult> {
  const { libraryID } = library;
  const query = search.query?.trim();
  const conditions: [string, string, string?][] = [];
  if (search.in_trash) conditions.push(["deleted", "true"]);
  if (search.collection) {
    conditions.push(
      ["collection", "is", (await findCollection(search.collection, libraryID)).key],
      ["recursive", "true"],
    );
  }
  if (search.saved_search) conditions.push(["savedSearch", "is", findSavedSearch(search.saved_search, libraryID).key]);

  const run = async (words?: string): Promise<number[]> => {
    const zoteroSearch = new Zotero.Search();
    zoteroSearch.libraryID = libraryID;
    zoteroSearch.addCondition("resultLevel", "item", "");
    for (const condition of conditions) zoteroSearch.addCondition(...condition);
    if (words) zoteroSearch.addCondition(`quicksearch-${search.scope ?? "fields"}`, "contains", words);
    return zoteroSearch.search();
  };
  let ids = await run(query);
  const words = query?.split(/\s+/).filter((word) => word.length > 2) ?? [];
  const isPartial = !ids.length && words.length > 1;
  if (isPartial) ids = rankByWords(await Promise.all(words.map(run)));

  const items: any[] = await Zotero.Items.getAsync(ids);
  const found = items.map((item) => ({ item, facts: factsOf(item) })).filter(({ facts }) => matches(facts, search));
  const order = search.sort ?? (query ? undefined : "added");
  if (order) {
    found.sort((a, b) => ORDERS[order](a.facts, b.facts));
  } else if (!isPartial) {
    // Zotero does not rank. An item with the words in its title is usually the one that is meant.
    const rank = ({ facts }: { facts: ItemFacts }) => {
      const title = fold(facts.title);
      return words.filter((word) => title.includes(fold(word))).length;
    };
    found.sort((a, b) => rank(b) - rank(a) || ORDERS.added(a.facts, b.facts));
  }
  const start = search.offset ?? 0;
  return {
    items: found.slice(start, start + (search.limit ?? found.length)).map(({ item }) => item),
    total: found.length,
    isPartial,
  };
}

function findSavedSearch(name: string, libraryID: number): any {
  const searches: any[] = Zotero.Searches.getByLibrary(libraryID);
  const found = searches.find((search) => search.key === name || fold(search.name) === fold(name));
  if (!found) throw new Error(`There is no saved search “${name}”. browse_library lists them.`);
  return found;
}

const MAX_COLLECTIONS = 300;
const MAX_TAGS = 80;
const MAX_ALL_TAGS = 3000;

async function countTags(libraryID: number): Promise<{ name: string; count: number }[]> {
  const rows: any[] = await Zotero.DB.queryAsync(
    "SELECT name, COUNT(*) AS count FROM itemTags JOIN tags USING (tagID) JOIN items USING (itemID) " +
      "WHERE libraryID=? AND itemID NOT IN (SELECT itemID FROM deletedItems) GROUP BY name ORDER BY count DESC, name",
    [libraryID],
  );
  return rows.map(({ name, count }) => ({ name, count }));
}

/** All tags, or the most frequent ones. */
export async function describeTags(library: any, isComplete: boolean): Promise<string> {
  const { libraryID } = library;
  const tags = await countTags(libraryID);
  if (!tags.length) return "There are no tags.";
  const colors: Map<string, { color: string }> = Zotero.Tags.getColors(libraryID);
  const shown = tags.slice(0, isComplete ? MAX_ALL_TAGS : MAX_TAGS);
  const list = shown.map(({ name, count }) => {
    const color = colors.get(name)?.color;
    return `${name} (${count}${color ? `, ${color}` : ""})`;
  });
  const rest = tags.length - shown.length;
  return `${list.join(", ")}${rest ? `, and ${rest} more` : ""}`;
}

/** What is in a library, and how it is organized. */
export async function describeLibrary(library: any): Promise<string> {
  const { libraryID } = library;
  const items: any[] = await Zotero.Items.getAll(libraryID, true, false);
  // Zotero counts annotations as items at the top level.
  const facts = items.filter((item) => !item.isAnnotation()).map(factsOf);
  const trashed: number[] = await Zotero.Items.getDeleted(libraryID, true);
  const documents = facts.filter(({ type }) => type !== "note" && type !== "attachment");
  const count = (noun: string, test: (item: ItemFacts) => boolean) => plural(facts.filter(test).length, noun);
  const looseNotes = count("note", ({ type }) => type === "note");
  const looseFiles = count("file", ({ type }) => type === "attachment");
  const nodes: CollectionNode[] = collectionsOf(libraryID).map((collection) => ({
    key: refOf(collection),
    name: collection.name,
    parentKey: collection.parentID ? refOf(Zotero.Collections.get(collection.parentID)) : null,
    count: collection.getChildItems(true).length,
  }));
  const searches: any[] = Zotero.Searches.getByLibrary(libraryID);
  const others = allLibraries().filter((other) => other !== library);
  const parts = [
    `# ${library.name}${library.editable ? "" : " (read-only)"}`,
    [
      plural(documents.length, "document"),
      `${looseNotes} and ${looseFiles} without a parent item`,
      `${count("item", ({ collections }) => !collections.length)} in no collection`,
      `${plural(documents.filter(({ files }) => !files.length).length, "document")} without a file`,
      `${plural(trashed.length, "item")} in the trash`,
    ].join(", "),
    `## Collections\n${describeCollections(nodes, MAX_COLLECTIONS) || "There are none yet."}`,
    `## Tags\n${await describeTags(library, false)}`,
    ...(searches.length ? [`## Saved searches\n${searches.map(({ name }) => `- ${name}`).join("\n")}`] : []),
    ...(others.length ? [`## Other libraries\n${others.map(({ name }) => `- ${name}`).join("\n")}`] : []),
  ];
  return parts.join("\n\n");
}

/** More selected items than this are only named by their keys, and even more are only counted. */
const MAX_DESCRIBED = 100;
const MAX_NAMED = 1000;

/** The items that the user has selected. */
export function describeSelection(selection: PaperRef[]): string {
  const items: any[] = selection
    .map(({ libraryID, key }) => Zotero.Items.getByLibraryAndKey(libraryID, key))
    .filter(Boolean);
  if (!items.length) return "Nothing is selected.";
  const lines = items
    .slice(0, MAX_DESCRIBED)
    .map((item) => (item.isFeedItem ? describeFeedItem(item) : describeFacts(factsOf(item))));
  const rest = items.slice(MAX_DESCRIBED, MAX_NAMED).map((item) => `[${refOf(item)}]`);
  if (rest.length) lines.push(`and ${rest.join(" ")}`);
  if (items.length > MAX_NAMED) lines.push(`and ${items.length - MAX_NAMED} more`);
  return [`Selected (${items.length}):`, ...lines].join("\n");
}

/** Without its key, which would lead to something else in the library. */
function describeFeedItem(item: any): string {
  const { title, creators, date, publication, doi } = factsOf(item);
  const address = doi || item.getField("url");
  return `From a feed, not in the library: ${[title, creators.join(", "), date, publication, address].filter(Boolean).join(". ")}`;
}

const HIDDEN_FIELDS = new Set(["title", "dateAdded", "dateModified"]);

/** Everything about one item, except for the text of its notes and files. */
export async function describeItem(item: any): Promise<string> {
  const { files, notes } = childrenOf(item);
  const facts = factsOf(item);
  const lines = [`[${facts.ref}] ${facts.title}`, `type: ${facts.type}`];
  if (item.deleted) lines.push("in the trash");
  if (item.parentItem) lines.push(`belongs to: [${refOf(item.parentItem)}] ${titleOf(item.parentItem)}`);
  if (item.isRegularItem()) {
    const creators = item.getCreators().map((creator: any) => {
      const type = Zotero.CreatorTypes.getName(creator.creatorTypeID);
      return creatorName(creator) + (type === "author" ? "" : ` (${type})`);
    });
    if (creators.length) lines.push(`creators: ${creators.join("; ")}`);
    for (const name of item.getUsedFields(true) as string[]) {
      if (!HIDDEN_FIELDS.has(name)) lines.push(`${name}: ${item.getField(name)}`);
    }
  }
  if (item.isAttachment())
    lines.push(`file: ${describeFile(item)}, ${item.attachmentFilename || item.getField("url")}`);
  if (facts.tags.length) lines.push(`tags: ${facts.tags.join(", ")}`);
  if (facts.collections.length) lines.push(`collections: ${facts.collections.join(", ")}`);
  for (const file of files)
    if (file !== item) lines.push(`file: [${refOf(file)}] ${titleOf(file)} (${describeFile(file)})`);
  for (const note of notes) lines.push(`note: [${refOf(note)}] ${titleOf(note)}`);
  for (const related of relatedItems(item)) lines.push(`related: [${refOf(related)}] ${titleOf(related)}`);
  lines.push(`added: ${facts.added}, changed: ${facts.modified}`);
  return lines.join("\n");
}

export const relatedItems = (item: any): any[] =>
  item.relatedItems.map((key: string) => Zotero.Items.getByLibraryAndKey(item.libraryID, key)).filter(Boolean);

export function readNote(html: string): string {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  return htmlToMarkdown((body.querySelector("div[data-schema-version]") ?? body).childNodes);
}

/** Groups of items that seem to be the same, with those that are the most complete first. */
export async function findDuplicates(library: any): Promise<string[][]> {
  const duplicates = new Zotero.Duplicates(library.libraryID);
  const ids: number[] = await (await duplicates.getSearchObject()).search();
  const seen = new Set<number>();
  const groups: string[][] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    const group: number[] = duplicates.getSetItemsByItemID(id);
    for (const other of group) seen.add(other);
    const items: any[] = await Zotero.Items.getAsync(group);
    const completeness = (item: any) =>
      item.getUsedFields(true).length + item.getAttachments().length * 5 + item.getNotes().length * 5;
    items.sort((a, b) => completeness(b) - completeness(a));
    groups.push(items.map((item) => describeFacts(factsOf(item))));
  }
  return groups;
}
