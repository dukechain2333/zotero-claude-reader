// The library tab of Zotero's main window: what is open and selected there, and
// how to show something in it.

import { parseLibraryLink } from "../../shared/links.ts";
import type { PaperRef } from "../../shared/types.ts";
import type { Place } from "../conversations/tools.ts";
import { logError, mainWindow } from "../env.ts";
import { openFile } from "../reader/view.ts";
import { collectionPath, loadLibrary, placeAt, refOf, titleOf } from "./read.ts";

/** Zotero creates the lists a moment after the window. */
const RETRY_MS = 200;
const MAX_TRIES = 150;

/** The rows that are selected in the list of collections. */
const openRows = (window: any): any[] => window?.ZoteroPane?.getCollectionTreeRows() ?? [];

/** The items that are selected in the library. */
export function selectedItems(window: any): PaperRef[] {
  const items: any[] = window.ZoteroPane?.getSelectedItems(false, { libraryTabOnly: true }) ?? [];
  return items.map((item) => ({ libraryID: item.libraryID, key: item.key, title: titleOf(item) }));
}

/** Where something new goes, as Zotero itself would do it: into the collection that is open in the window. */
export function openPlace(window: any): Place {
  const rows = openRows(window);
  const [row] = rows;
  const libraryID = row?.ref?.libraryID ?? Zotero.Libraries.userLibraryID;
  return placeFor(libraryID, rows.length === 1 && row.isCollection() ? row.ref : undefined);
}

/** A place in a library, or in the user's own one if this library cannot be changed. */
export function placeFor(libraryID: number, collection?: any): Place {
  const { editable, libraryType } = Zotero.Libraries.get(libraryID);
  if (editable && libraryType !== "feed") return placeAt(libraryID, collection);
  return placeAt(Zotero.Libraries.userLibraryID);
}

/** Says in one line which part of the library is open. */
export function describeView(window: any): string {
  const rows = openRows(window).filter((row) => row.ref?.libraryID);
  const search: string = window.document.getElementById("zotero-tb-search-textbox")?.value.trim() ?? "";
  const filter = search ? `, filtered by the words “${search}”` : "";
  return `Open: ${rows.map(describeRow).join(", ") || "nothing"}${filter}`;
}

function describeRow(row: any): string {
  const { ref } = row;
  const library = `the library “${Zotero.Libraries.get(ref.libraryID).name}”`;
  if (row.isCollection()) return `the collection “${collectionPath(ref)}” [${refOf(ref)}] in ${library}`;
  if (row.isSearch()) return `the saved search “${ref.name}” in ${library}`;
  if (row.isFeed()) return `the feed “${ref.name}”`;
  return row.isLibrary() || row.isGroup() ? library : `“${row.getName()}” in ${library}`;
}

/** Calls the listener when the user opens or selects something else. */
export function onViewChange(window: any, listener: () => void): () => void {
  const trees: any[] = [];
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Zotero's own listeners would not be called after an error.
  const onSelect = () => {
    try {
      listener();
    } catch (error) {
      logError(error);
    }
  };
  const connect = () => {
    const { collectionsView, itemsView } = window.ZoteroPane ?? {};
    if (!collectionsView || !itemsView) {
      if (++tries < MAX_TRIES) timer = setTimeout(connect, RETRY_MS);
      return;
    }
    trees.push(collectionsView, itemsView);
    for (const tree of trees) tree.onSelect.addListener(onSelect);
    if (tries) onSelect();
  };
  connect();
  return () => {
    clearTimeout(timer);
    for (const tree of trees) tree.onSelect.removeListener(onSelect);
  };
}

/** Selects items in the library, and brings it to the front. */
export async function showItems(refs: Pick<PaperRef, "libraryID" | "key">[]): Promise<void> {
  await Promise.all([...new Set(refs.map(({ libraryID }) => libraryID))].map(loadLibrary));
  const ids = refs.map(({ libraryID, key }) => Zotero.Items.getByLibraryAndKey(libraryID, key)?.id).filter(Boolean);
  if (!ids.length) throw new Error("This is no longer in your library.");
  const window = await mainWindow();
  await window.ZoteroPane.selectItems(ids);
  window.focus();
}

export async function showCollection(collection: any): Promise<void> {
  const window = await mainWindow();
  window.Zotero_Tabs.select("zotero-pane");
  await window.ZoteroPane.collectionsView.selectCollection(collection.id);
  window.focus();
}

/** Opens an address such as zotero://select/library/items/ABCD2345. */
export async function openLibraryLink(url: string): Promise<void> {
  const link = parseLibraryLink(url);
  if (!link) throw new Error("Zotero cannot open this address.");
  const { kind, key, groupID, isFile, page } = link;
  const libraryID = groupID ? Zotero.Groups.getLibraryIDFromGroupID(groupID) : Zotero.Libraries.userLibraryID;
  if (libraryID) await loadLibrary(libraryID);
  const objects = kind === "item" ? Zotero.Items : Zotero.Collections;
  const object = libraryID && objects.getByLibraryAndKey(libraryID, key);
  if (!object) throw new Error("This is no longer in your library.");
  if (kind === "collection") return showCollection(object);
  const file = isFile && (object.isAttachment() ? object : await object.getBestAttachment());
  if (file) await openFile(file.id, page ? { pageIndex: page - 1 } : undefined);
  else await showItems([object]);
}
