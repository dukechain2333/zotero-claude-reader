// Work on the files of items: their names, the papers they are, and copies in other libraries.

import { plural } from "../../shared/format.ts";
import { isConversationNote } from "../notes/conversation-note.ts";
import type { Change } from "./changes.ts";
import { refOf, titleOf } from "./read.ts";

/** Plans to name files after their items. Null if all names are right. */
export async function planFileNames(items: any[]): Promise<Change | null> {
  const files: any[] = items.flatMap((item) =>
    item.isAttachment() ? [item] : Zotero.Items.get(item.getAttachments()),
  );
  const { canRenameFileFromParent, renameFileFromParent } = ChromeUtils.importESModule(
    "chrome://zotero/content/renameFiles.mjs",
  );
  const planned: { file: any; before: string; after: string }[] = [];
  for (const file of files) {
    if (!(await canRenameFileFromParent(file))) continue;
    const before: string = file.attachmentFilename;
    const base = Zotero.Attachments.getFileBaseNameFromItem(file.parentItem, {
      attachmentTitle: file.getField("title"),
    });
    const after = `${base}.${Zotero.Attachments.getCorrectFileExtension(file)}`;
    if (before !== after) planned.push({ file, before, after });
  }
  if (!planned.length) return null;
  return {
    title: `Rename ${plural(planned.length, "file")}`,
    details: planned.map(({ before, after }) => `${before} → ${after}`),
    isAdditive: false,
    apply: async () => {
      for (const { file } of planned) await renameFileFromParent(file);
    },
  };
}

/** Creates the items that PDFs belong to. Says for each file what came out of it. */
export async function identifyFiles(files: any[]): Promise<string[]> {
  const { RecognizeDocument } = Zotero;
  const suitable = files.filter((file) => RecognizeDocument.canRecognize(file));
  if (suitable.length) await RecognizeDocument.recognizeItems(suitable);
  return files.map((file) => {
    const { parentItem } = file;
    if (parentItem) return `[${refOf(file)}] belongs to [${refOf(parentItem)}] ${titleOf(parentItem)}`;
    const reason = suitable.includes(file)
      ? "Zotero does not know this paper"
      : "this is not a PDF or EPUB without a parent item";
    return `[${refOf(file)}] ${titleOf(file)}: ${reason}`;
  });
}

/** What goes along when Zotero copies an item to another library. The user chooses it in Zotero's settings. */
const PARTS = {
  notes: "copyChildNotes",
  files: "copyChildFileAttachments",
  links: "copyChildLinks",
  annotations: "copyAnnotations",
  tags: "copyTags",
};

type Part = keyof typeof PARTS;

export const copiedParts = (): Part[] =>
  (Object.keys(PARTS) as Part[]).filter((part) => Zotero.Prefs.get(`groups.${PARTS[part]}`));

/** Copies items to another library, or finds the copies that are there already. */
export async function copyItems(items: any[], library: any, collection: any): Promise<any[]> {
  if (!library.editable) throw new Error(`The user cannot change the library “${library.name}”.`);
  const copies: any[] = [];
  for (const item of items) {
    if (item.libraryID === library.libraryID) throw new Error(`“${titleOf(item)}” is in this library already.`);
    if (!item.isRegularItem()) throw new Error("Only documents can be copied. Their notes and files go along.");
    copies.push(await Zotero.DB.executeTransaction(() => copyItem(item, library, collection)));
  }
  return copies;
}

async function copyItem(item: any, library: any, collection: any): Promise<any> {
  const { libraryID } = library;
  const parts = copiedParts();
  const options = { skipTags: !parts.includes("tags") };
  const existing = await item.getLinkedItem(libraryID, true);
  const copy = existing || item.clone(libraryID, options);
  if (collection) copy.addToCollection(collection.id);
  if (!existing || collection) await copy.save({ skipSelect: true });
  if (existing) return copy;
  await copy.addLinkedItem(item);
  for (const note of parts.includes("notes") ? Zotero.Items.get(item.getNotes()) : []) {
    const tags = note.getTags().map(({ tag }: { tag: string }) => tag);
    // What the user has asked Claude is not meant for others.
    if (isConversationNote(note.getNote(), tags)) continue;
    const newNote = note.clone(libraryID, options);
    newNote.parentID = copy.id;
    await newNote.save({ skipSelect: true });
    if (library.filesEditable) await Zotero.Notes.copyEmbeddedImages(note, newNote);
    await newNote.addLinkedItem(note);
  }
  for (const file of Zotero.Items.get(item.getAttachments())) {
    const isLink = file.attachmentLinkMode === Zotero.Attachments.LINK_MODE_LINKED_URL;
    if (!parts.includes(isLink ? "links" : "files") || (!isLink && !library.filesEditable)) continue;
    // The other members of a group do not have files that are only linked.
    if (file.attachmentLinkMode === Zotero.Attachments.LINK_MODE_LINKED_FILE) continue;
    const newFile = await Zotero.Attachments.copyAttachmentToLibrary(file, libraryID, copy.id);
    if (parts.includes("annotations")) await Zotero.Items.copyChildItems(file, newFile);
  }
  return copy;
}
