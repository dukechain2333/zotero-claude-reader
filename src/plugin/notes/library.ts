// Papers, notes and files in the user's Zotero library.

import type { PaperRef } from "../../shared/types.ts";
import { loadImage } from "../conversations/store.ts";
import type { Place } from "../conversations/tools.ts";
import { logError, mainWindow, newId } from "../env.ts";
import { shrink } from "../images.ts";
import { prefs } from "../prefs.ts";
import { pageLabels } from "../reader/view.ts";
import type { LibraryLinks } from "./conversation-note.ts";

/** Saves without selecting the item in the library, and lets Zotero wait a little before it syncs. */
export function saveOptions(): object {
  return { skipSelect: true, notifierData: { autoSyncDelay: Zotero.Notes.AUTO_SYNC_DELAY } };
}

/** Zotero's item for a paper, or null if it is gone. */
export async function itemOf({ libraryID, key }: PaperRef): Promise<any> {
  const library = Zotero.Libraries.get(libraryID);
  if (!library) return null;
  await library.waitForDataLoad("item");
  return Zotero.Items.getByLibraryAndKey(libraryID, key) || null;
}

/** The PDFs and other files of a paper. A file without a parent item is a paper of its own. */
export function filesOf(item: any): any[] {
  return item.isAttachment() ? [item] : Zotero.Items.get(item.getAttachments(true));
}

/** Keys that the paper had before: as a file without a parent item, or as a duplicate that was merged. */
export function formerKeys(item: any): string[] {
  const files = item.isAttachment() ? [] : filesOf(item).map(({ key }) => key);
  const merged: string[] = item.getRelationsByPredicate(Zotero.Relations.replacedItemPredicate);
  return [...files, ...merged.map((uri) => uri.split("/").at(-1)!)];
}

/** Whether the plugin and Claude can add something without asking. All members of a group can see what is there. */
export function canAddTo(libraryID: number): boolean {
  const library = Zotero.Libraries.get(libraryID);
  if (!library?.editable) return false;
  return library.isGroup ? prefs.keepGroupNotes : library.libraryType === "user";
}

/** Whether conversations are kept as notes in a library. */
export function canKeepNotes(libraryID: number): boolean {
  return prefs.keepNotes && canAddTo(libraryID);
}

export function canSaveFiles(libraryID: number): boolean {
  return Zotero.Libraries.get(libraryID)?.filesEditable === true;
}

const relatedTo = (item: any): Promise<any[]> =>
  Zotero.Relations.getByPredicateAndObject(
    "item",
    Zotero.Relations.relatedItemPredicate,
    Zotero.URI.getItemURI(item),
  );

/** The notes about a paper, including those in the trash, oldest first. */
export async function notesOf(item: any): Promise<any[]> {
  const notes = new Set<any>(item.isRegularItem() ? Zotero.Items.get(item.getNotes(true)) : []);
  // A file without a parent item cannot have notes of its own. They are related items instead.
  for (const file of filesOf(item)) {
    for (const related of await relatedTo(file)) {
      if (related.isNote()) notes.add(related);
    }
  }
  const list = [...notes];
  await Zotero.Items.loadDataTypes(list);
  return list.sort((a, b) => a.dateAdded.localeCompare(b.dateAdded) || a.id - b.id);
}

/** The papers that a note is about. */
export function papersOfNote(note: any): any[] {
  if (note.parentItem) return [note.parentItem];
  const related: string[] = note.relatedItems;
  return related
    .map((key) => Zotero.Items.getByLibraryAndKey(note.libraryID, key))
    .filter((item) => item && !item.isNote())
    .map((item) => item.topLevelItem ?? item);
}

/** The papers with a note that contains a piece of HTML. */
export async function papersWithNote(html: string): Promise<any[]> {
  const ids = await Zotero.DB.columnQueryAsync("SELECT itemID FROM itemNotes WHERE INSTR(note, ?) > 0", html);
  const items: any[] = await Zotero.Items.getAsync(ids);
  return items.filter((item) => item.isNote() && !item.deleted).flatMap(papersOfNote);
}

/** Tags of what Claude has added. */
export const NOTE_TAG = "Claude note";
const PICTURE_TAG = "Claude picture";
/** Type of the tags that did not come from the user. */
const AUTOMATIC = 1;
/** Zotero's server does not take longer notes, and then the sync ends with an error. */
const MAX_NOTE_LENGTH = 500_000;

/** A note that is not saved yet. */
function buildNote(libraryID: number, html: string, tag: string): any {
  if (html.length > MAX_NOTE_LENGTH) throw new Error("This is too long for one Zotero note. Split it up.");
  const note = new Zotero.Item("note");
  note.libraryID = libraryID;
  note.setNote(html);
  note.addTag(tag, AUTOMATIC);
  return note;
}

/** Adds a note to a paper. */
export async function createNote(item: any, html: string, tag: string): Promise<any> {
  const note = buildNote(item.libraryID, html, tag);
  if (item.isRegularItem()) note.parentID = item.id;
  else note.setCollections(item.getCollections());
  await Zotero.DB.executeTransaction(async () => {
    await note.save(saveOptions());
    if (!item.isRegularItem()) await relate(note, item);
  });
  return note;
}

/** Adds a note that belongs to no paper. */
export async function createLooseNote({ libraryID, collection }: Place, html: string, tag: string): Promise<any> {
  const note = buildNote(libraryID, html, tag);
  if (collection) note.addToCollection(collection);
  await note.saveTx(saveOptions());
  return note;
}

/** Connects something with a file that has no parent item, because such a file cannot have children. */
async function relate(added: any, file: any): Promise<void> {
  added.addRelatedItem(file);
  await added.save(saveOptions());
  file.addRelatedItem(added);
  await file.save(saveOptions());
}

/** Longest edge of an image in a note. Enough to read a formula, and small enough for the user's storage. */
const NOTE_IMAGE_EDGE = 1200;

/** Puts copies of images into a note. Returns the key of each copy by the id of the image. */
export async function copyImages(paper: PaperRef, imageIds: string[], note: any): Promise<Map<string, string>> {
  const copies = new Map<string, string>();
  if (!canSaveFiles(paper.libraryID)) return copies;
  for (const id of imageIds) {
    try {
      const data = await loadImage(paper, id);
      if (!data) continue;
      const blob = await shrink(data, NOTE_IMAGE_EDGE);
      const options = { blob, parentItemID: note.id, saveOptions: saveOptions() };
      copies.set(id, (await Zotero.Attachments.importEmbeddedImage(options)).key);
    } catch (error) {
      // The text is worth saving without the image.
      logError(error);
    }
  }
  return copies;
}

/** Adds an image file to a paper. */
export async function attachPicture(item: any, png: Uint8Array, title: string): Promise<any> {
  const file = PathUtils.join(Zotero.getTempDirectory().path, `${newId()}.png`);
  await IOUtils.write(file, png);
  const attachment = await Zotero.Attachments.importFromFile({
    file,
    moveFile: true,
    fileBaseName: Zotero.File.getValidFileName(title).slice(0, 80).trim() || "Picture",
    contentType: "image/png",
    title,
    ...(item.isRegularItem()
      ? { parentItemID: item.id }
      : { libraryID: item.libraryID, collections: item.getCollections() }),
    saveOptions: saveOptions(),
  });
  attachment.addTag(PICTURE_TAG, AUTOMATIC);
  await Zotero.DB.executeTransaction(async () => {
    await attachment.save(saveOptions());
    if (!item.isRegularItem()) await relate(attachment, item);
  });
  return attachment;
}

export async function replacePicture(attachment: any, png: Uint8Array, title: string): Promise<void> {
  await IOUtils.write(await attachment.getFilePathAsync(), png);
  attachment.setField("title", title);
  attachment.attachmentSyncState = Zotero.Sync.Storage.Local.SYNC_STATE_TO_UPLOAD;
  await attachment.saveTx(saveOptions());
}

/** Link to a page of a PDF, with the number that is printed on it. Null for files without pages. */
function pageLink(
  libraryID: number,
  attachmentKey: string | undefined,
  page: number,
): { url: string; label: string } | null {
  const file = attachmentKey && Zotero.Items.getByLibraryAndKey(libraryID, attachmentKey);
  if (!file || !file.isPDFAttachment()) return null;
  const reader = Zotero.Reader._readers.find((candidate: any) => candidate.itemID === file.id);
  return {
    url: `zotero://open-pdf/${Zotero.API.getLibraryPrefix(libraryID)}/items/${file.key}?page=${page}`,
    label: (reader && pageLabels(reader)[page - 1]) || String(page),
  };
}

export function libraryLinks(libraryID: number): LibraryLinks {
  return {
    fileURI: (key) => `${Zotero.URI.getLibraryURI(libraryID)}/items/${key}`,
    pageLink: (key, page) => pageLink(libraryID, key, page),
    itemLink: (key) => `zotero://select/${Zotero.API.getLibraryPrefix(libraryID)}/items/${key}`,
  };
}

export async function openItem(item: any): Promise<void> {
  if (item.isNote()) {
    await Zotero.Notes.open(item.id, undefined, { openInWindow: Zotero.Prefs.get("openNoteInNewWindow") });
  } else {
    const { ZoteroPane } = await mainWindow();
    await ZoteroPane.viewAttachment(item.id);
  }
}

/** Reads an image from a note, and gets it from the server if it is not on this computer yet. */
export async function readNoteImage(libraryID: number, key: string): Promise<Uint8Array | null> {
  const file = Zotero.Items.getByLibraryAndKey(libraryID, key);
  if (!file) return null;
  try {
    if (!(await file.getFilePathAsync())) await Zotero.Sync.Runner.downloadFile(file);
    const path = await file.getFilePathAsync();
    return path ? await IOUtils.read(path) : null;
  } catch (error) {
    logError(error);
    return null;
  }
}
