// Turns items into text for other programs, or for a list of references.

import { fold } from "./facts.ts";

/** Zotero's translators by the names that Claude uses for them. */
export const FORMATS = new Map([
  ["bibtex", "9cb70025-a888-4a29-a210-93ec52da40d4"],
  ["biblatex", "b6e39b57-8942-4d11-8259-342c46ce395f"],
  ["ris", "32d59d2d-b65a-4da4-b0a3-bdd3cfb979e7"],
  ["csl-json", "bc03b4fe-436d-4a1f-ba59-de4d2d7a63f7"],
]);

export async function exportItems(items: any[], format: string, style = "APA"): Promise<string> {
  const documents = items.filter((item) => item.isRegularItem());
  if (!documents.length) throw new Error("Only documents can be exported, not notes or files.");
  if (format === "bibliography") return formatBibliography(documents, style);
  const translatorID = FORMATS.get(format);
  if (!translatorID) throw new Error(`There is no format “${format}”.`);
  // They load a while after Zotero has started.
  await Zotero.Translators.init();
  const translation = new Zotero.Translate.Export();
  translation.setItems([...documents]);
  translation.setTranslator(translatorID);
  await translation.translate();
  // BibTeX also says where the files are on this computer, which is nobody else's business.
  return translation.string.replace(/^\tfile = \{.*\},?\n/gm, "").trim();
}

async function formatBibliography(items: any[], name: string): Promise<string> {
  await Zotero.Styles.init();
  const styles: any[] = Zotero.Styles.getVisible();
  const wanted = fold(name);
  const style =
    styles.find(({ styleID, title }) => fold(title) === wanted || styleID.endsWith(`/${wanted}`)) ??
    styles.find(({ title }) => fold(title).includes(wanted));
  if (!style)
    throw new Error(`The style “${name}” is not installed. There are: ${styles.map(({ title }) => title).join("; ")}.`);
  const format = { mode: "bibliography", contentType: "", id: style.styleID, locale: "" };
  return Zotero.QuickCopy.getContentFromItems(items, format).text.trim();
}
