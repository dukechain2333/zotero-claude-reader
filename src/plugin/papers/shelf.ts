// Knows which papers are in the user's libraries, adds others, and keeps track
// of what is being done for the papers on the cards in the chat.

import { pageOfPaper } from "../../shared/links.ts";
import type { PaperCard, PaperStatus } from "../../shared/types.ts";
import type { Place } from "../conversations/tools.ts";
import { errorMessage, logError } from "../env.ts";
import type { LibraryAccess } from "../institution/access.ts";
import { allLibraries, loadLibrary } from "../library/read.ts";
import { saveOptions } from "../notes/library.ts";
import { findFile } from "./files.ts";
import { identifiersOf, normalizeTitle, parseIdentifier } from "./identifiers.ts";
import { shortAuthors } from "./results.ts";
import { lookUp, recall } from "./search.ts";
import type { FoundPaper } from "./sources.ts";
import { saveTranslation, translate } from "./translate.ts";

/** Enough to find a paper in the library. */
export type PaperName = Pick<FoundPaper, "id" | "ids" | "title" | "year">;

/** Shorter titles, such as "Introduction", can belong to different papers. */
const MIN_TITLE_LENGTH = 16;
const MAX_YEARS_APART = 3;

interface Entry {
  libraryID: number;
  names: string[];
  year: number;
}

const entries = new Map<number, Entry>();
/** Ids of items by the identifiers and titles that they have. */
const byName = new Map<string, Set<number>>();
const loading = new Map<number, Promise<void>>();
const isLoaded = new Set<number>();
const statuses = new Map<string, Pick<PaperStatus, "activity" | "problem">>();
const listeners = new Set<() => void>();
let observerID: string | null = null;

/** Calls the listener when the status of a paper may have changed. */
export function onShelfChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const notify = () => {
  for (const listener of listeners) listener();
};

export function startShelf(): void {
  const observer = {
    notify: (event: string, _type: string, ids: number[]) => {
      let isRelevant = false;
      for (const id of ids) {
        const item = event === "delete" ? null : Zotero.Items.get(id);
        // A file or a note changes what is known about its paper.
        const paper = item?.parentItem ?? item;
        if (!paper || !loading.has(paper.libraryID)) {
          isRelevant = remove(id) || isRelevant;
          continue;
        }
        remove(paper.id);
        add(paper);
        isRelevant = true;
      }
      if (isRelevant) notify();
    },
  };
  observerID = Zotero.Notifier.registerObserver(observer, ["item"], "claude-reader-shelf");
}

export function stopShelf(): void {
  if (observerID) Zotero.Notifier.unregisterObserver(observerID);
  observerID = null;
}

/** What the item says about its paper. */
export function paperOf(item: any): FoundPaper {
  const field = (name: string): string => item.getField(name);
  const ids = identifiersOf({
    DOI: field("DOI"),
    url: field("url"),
    ISBN: field("ISBN"),
    extra: field("extra"),
    archiveID: field("archiveID"),
  });
  const year = Number(field("year"));
  return {
    id: ids[0] ?? itemId(item),
    ids,
    title: item.getDisplayTitle(),
    authors: item.getCreators().map(({ firstName, lastName }: any) => [firstName, lastName].filter(Boolean).join(" ")),
    ...(year ? { year } : {}),
  };
}

function add(item: any): void {
  if (item.deleted || !item.isRegularItem()) return;
  const { ids, title, year = 0 } = paperOf(item);
  const name = normalizeTitle(title);
  const names = name.length >= MIN_TITLE_LENGTH ? [...ids, `title:${name}`] : ids;
  entries.set(item.id, { libraryID: item.libraryID, names, year });
  for (const one of names) byName.set(one, (byName.get(one) ?? new Set()).add(item.id));
}

function remove(itemID: number): boolean {
  const entry = entries.get(itemID);
  if (!entry) return false;
  entries.delete(itemID);
  for (const name of entry.names) byName.get(name)?.delete(itemID);
  return true;
}

/** Reads the papers of a library once. After that, the index follows the changes. */
export function loadShelf(libraryID: number): Promise<void> {
  let loaded = loading.get(libraryID);
  if (!loaded) {
    loaded = (async () => {
      await loadLibrary(libraryID);
      const items: any[] = await Zotero.Items.getAll(libraryID, true);
      for (const item of items) if (!entries.has(item.id)) add(item);
      isLoaded.add(libraryID);
      notify();
    })();
    loaded.catch(() => loading.delete(libraryID));
    loading.set(libraryID, loaded);
  }
  return loaded;
}

const isFile = (file: any) => file.isPDFAttachment() || file.isEPUBAttachment();
export const hasFile = (item: any): boolean => Zotero.Items.get(item.getAttachments()).some(isFile);

/** The item of a paper. Prefers one library, and among several items the one with a file. */
export function findPaper({ ids, title, year }: Pick<PaperName, "ids" | "title" | "year">, libraryID: number): any {
  const found = new Set(ids.flatMap((id) => [...(byName.get(id) ?? [])]));
  if (!found.size) {
    for (const id of byName.get(`title:${normalizeTitle(title)}`) ?? []) {
      const other = entries.get(id)!.year;
      if (!year || !other || Math.abs(year - other) <= MAX_YEARS_APART) found.add(id);
    }
  }
  const rank = (item: any) => (item.libraryID === libraryID ? 2 : 0) + (hasFile(item) ? 1 : 0);
  const items: any[] = Zotero.Items.get([...found]);
  return items.sort((a, b) => rank(b) - rank(a) || a.id - b.id)[0] ?? null;
}

/** Cards of items in the library have ids such as "item:1/ABCD2345". */
export const itemId = ({ libraryID, key }: { libraryID: number; key: string }): string => `item:${libraryID}/${key}`;

function itemOfCard(id: string): any {
  const [, libraryID, key] = /^item:(\d+)\/(\w+)$/.exec(id) ?? [];
  // Zotero throws an error for items that it has not loaded yet.
  if (!key || !isLoaded.has(Number(libraryID))) return null;
  return Zotero.Items.getByLibraryAndKey(Number(libraryID), key) || null;
}

export function cardOf(item: any, remark?: string): PaperCard {
  const { title, authors, year } = paperOf(item);
  const venue: string = item.getField("publicationTitle", false, true) || item.getField("repository");
  return {
    id: itemId(item),
    title,
    details: [shortAuthors(authors), year, venue].filter(Boolean).join(" · "),
    ...(remark ? { remark } : {}),
  };
}

/** The item of the paper on a card. Null if it is not in a library, or as long as the libraries are not loaded. */
export function itemOf(card: Pick<PaperCard, "id" | "title">, libraryID: number): any {
  const item = itemOfCard(card.id) ?? findPaper(nameOf(card), libraryID);
  return item && !item.deleted ? item : null;
}

/** What a card shows besides the details of the paper. */
export function statusOf(card: PaperCard, libraryID: number): PaperStatus {
  const item = itemOf(card, libraryID);
  return {
    ...(item ? { item: { libraryID: item.libraryID, key: item.key, hasFile: hasFile(item) } } : {}),
    ...(statuses.get(card.id) ?? (item && statuses.get(itemId(item)))),
  };
}

const nameOf = ({ id, title }: Pick<PaperCard, "id" | "title">): PaperName => recall(id) ?? { id, ids: [id], title };

export function setStatus(id: string, status: Pick<PaperStatus, "activity" | "problem"> | null): void {
  if (status) statuses.set(id, status);
  else statuses.delete(id);
  notify();
}

export interface Shelved {
  item: any;
  isNew: boolean;
  /** Why there is no PDF. */
  problem?: string;
}

export interface ShelfOptions {
  place: Place;
  tags?: string[];
  /** Null if only the details are wanted. */
  files: { access: LibraryAccess | null } | null;
}

const running = new Map<string, Promise<Shelved>>();

/** Adds the paper on a card with its PDF, or only gets the PDF if the paper is in the library already. */
export function shelve(card: Pick<PaperCard, "id" | "title">, options: ShelfOptions): Promise<Shelved> {
  const { id } = card;
  const key = `${options.place.libraryID} ${id}`;
  let work = running.get(key);
  if (!work) {
    work = (async () => {
      setStatus(id, { activity: itemOf(card, options.place.libraryID) ? "Looking for the PDF…" : "Adding…" });
      try {
        const { item, isNew } = await addItem(card, options.place);
        await tag(item, options.tags ?? []);
        if (!options.files) return { item, isNew };
        const onActivity = (activity: string) => setStatus(id, { activity });
        const result = await findFile(item, { pdf: recall(id)?.pdf, access: options.files.access, onActivity });
        // Another card can show the same paper as an item of the library.
        setStatus(itemId(item), "file" in result ? null : result);
        return { item, isNew, ...("file" in result ? {} : result) };
      } catch (error) {
        logError(error);
        setStatus(id, { problem: errorMessage(error) });
        throw error;
      } finally {
        running.delete(key);
        if (statuses.get(id)?.activity) setStatus(id, null);
      }
    })();
    running.set(key, work);
  }
  return work;
}

async function tag(item: any, tags: string[]): Promise<void> {
  for (const name of tags) item.addTag(name);
  if (item.hasChanged()) await item.saveTx(saveOptions());
}

async function addItem(card: Pick<PaperCard, "id" | "title">, place: Place): Promise<{ item: any; isNew: boolean }> {
  const { libraryID } = place;
  const library = await loadLibrary(libraryID);
  await loadShelves(libraryID);
  const own = itemOfCard(card.id);
  if (own) return { item: own, isNew: false };

  const identifier = parseIdentifier(card.id);
  const paper = recall(card.id) ?? (identifier && (await lookUp(identifier)));
  const existing = findPaper(paper ?? nameOf(card), libraryID);
  if (existing?.libraryID === libraryID) {
    await file(existing, place);
    return { item: existing, isNew: false };
  }
  if (!library.editable) throw new Error(`The library “${library.name}” cannot be changed.`);
  if (!paper) throw new Error(`Zotero could not find out what “${card.title || card.id}” is.`);
  const collections = collectionIds(place);
  for (const one of paper.ids.map(parseIdentifier)) {
    const details = one && (await translate(one));
    if (!details) continue;
    // Many publishers do not register it with the DOI.
    if (!details.abstractNote && paper.abstract) details.abstractNote = paper.abstract;
    return { item: await saveTranslation(details, libraryID, collections), isNew: true };
  }
  return { item: await createItem(paper, libraryID, collections), isNew: true };
}

/** The id of the collection in a list, the way Zotero wants to have it. */
function collectionIds({ libraryID, collection }: Place): number[] {
  const id = collection && Zotero.Collections.getByLibraryAndKey(libraryID, collection)?.id;
  return id ? [id] : [];
}

async function file(item: any, { collection }: Place): Promise<void> {
  if (collection) item.addToCollection(collection);
  if (!item.hasChanged()) return;
  await Zotero.DB.executeTransaction(async () => {
    await item.save(saveOptions());
    Zotero.UndoHistory.stageAction("undo-action-add-to-collection", { count: 1 });
  });
}

/** Creates an item from what a search service says. */
async function createItem(paper: FoundPaper, libraryID: number, collections: number[]): Promise<any> {
  const identifier = (kind: string) => paper.ids.map(parseIdentifier).find((one) => one?.kind === kind)?.value;
  const item = new Zotero.Item("journalArticle");
  item.libraryID = libraryID;
  item.setField("title", paper.title);
  item.setCreators(paper.authors.map((name) => Zotero.Utilities.cleanAuthor(name, "author", name.includes(","))));
  if (paper.year) item.setField("date", String(paper.year));
  if (paper.venue) item.setField("publicationTitle", paper.venue);
  if (paper.abstract) item.setField("abstractNote", paper.abstract);
  const doi = identifier("doi");
  if (doi) item.setField("DOI", doi);
  const url = doi ? "" : pageOfPaper(paper.id);
  if (url) item.setField("url", url);
  item.setCollections(collections);
  await item.saveTx(saveOptions());
  return item;
}

/** The works in a BibTeX, RIS or CSL JSON text in Zotero's own format, for papers that no service knows. */
export async function readWorks(text: string): Promise<any[]> {
  const translation = new Zotero.Translate.Import();
  translation.setString(text);
  const translators: any[] = await translation.getTranslators();
  if (!translators.length) throw new Error("Zotero does not understand this. It takes BibTeX, RIS and CSL JSON.");
  translation.setTranslator(translators[0]);
  return translation.translate({ libraryID: false, saveAttachments: false });
}

/** Adds one of these works, unless it is there already. */
export async function addWork(work: any, place: Place, tags: string[]): Promise<Shelved> {
  const { libraryID } = place;
  const year = Number(/\d{4}/.exec(work.date ?? "")?.[0]);
  const name = { ids: identifiersOf(work), title: work.title ?? "", ...(year ? { year } : {}) };
  const existing = findPaper(name, libraryID);
  const isNew = existing?.libraryID !== libraryID;
  const item = isNew ? await saveTranslation(work, libraryID, collectionIds(place)) : existing;
  if (!isNew) await file(item, place);
  await tag(item, tags);
  return { item, isNew };
}

const PARALLEL = 3;

/** Works on a few papers at the same time. */
export async function inParallel<T, R>(values: T[], work: (value: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < values.length) {
      const index = next++;
      results[index] = await work(values[index]!);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return results;
}

/** The libraries in which to look for papers. The first one is the most important. */
export async function loadShelves(libraryID: number): Promise<void> {
  const others = allLibraries().filter((library) => library.libraryID !== libraryID);
  await Promise.all([libraryID, ...others.map((library) => library.libraryID)].map(loadShelf));
}
