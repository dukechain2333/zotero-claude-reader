// Asks Zotero's translators about papers, the way “Add by Identifier” and
// Zotero's browser extension do it.

import { logError } from "../env.ts";
import { HiddenPage } from "../institution/page.ts";
import { saveOptions } from "../notes/library.ts";
import { type Identifier, type IdentifierKind, idOf } from "./identifiers.ts";

const NAMES: Partial<Record<IdentifierKind, string>> = { doi: "DOI", arxiv: "arXiv", pmid: "PMID", isbn: "ISBN" };

/** What Zotero has found as JSON, because a paper is first shown to the user and then added. */
const known = new Map<string, string>();

/** The details of a paper in Zotero's own format. Null if Zotero does not find it. */
export async function translate(identifier: Identifier): Promise<any> {
  const id = idOf(identifier);
  if (!known.has(id)) {
    const details = await ask(identifier);
    if (!details) return null;
    known.set(id, JSON.stringify(details));
  }
  return JSON.parse(known.get(id)!);
}

async function ask(identifier: Identifier): Promise<any> {
  try {
    const found = await (identifier.kind === "url" ? translatePage(identifier.value) : search(identifier));
    return found.find(({ itemType }) => itemType !== "note" && itemType !== "attachment") ?? null;
  } catch (error) {
    // Zotero also reports it this way when no translator has found anything.
    logError(error);
    return null;
  }
}

/**
 * Adds an item with details from `translate`. A translation could do that itself,
 * but then Zotero selects the item, and the user loses the selection they had.
 */
export async function saveTranslation(details: any, libraryID: number, collections: number[]): Promise<any> {
  const { ItemSaver } = Zotero.Translate;
  const saver = new ItemSaver({
    libraryID,
    collections,
    attachmentMode: ItemSaver.ATTACHMENT_MODE_IGNORE,
    forceTagType: 1,
    saveOptions: saveOptions(),
  });
  const [item] = await saver.saveItems([details], () => {});
  return item;
}

async function search({ kind, value }: Identifier): Promise<any[]> {
  const name = NAMES[kind];
  if (!name) return [];
  const translation = new Zotero.Translate.Search();
  translation.setIdentifier({ [name]: value });
  translation.setTranslator(await translation.getTranslators());
  return translation.translate({ libraryID: false, saveAttachments: false });
}

async function translatePage(url: string): Promise<any[]> {
  const page = new HiddenPage();
  try {
    await page.open(url);
    return await page.translate();
  } finally {
    page.destroy();
  }
}
