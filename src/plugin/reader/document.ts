// Reads the text and details of the paper that is open in the reader.

import type { PaperRef } from "../../shared/types.ts";
import { type DocumentText, markPages } from "../conversations/prompt.ts";
import { textDir } from "../conversations/store.ts";
import { log, logError } from "../env.ts";

const cache = new Map<string, Promise<DocumentText>>();
const CACHE_SIZE = 8;

/** The paper that an attachment belongs to. */
export function paperOf(attachment: any): PaperRef {
  const item = attachment.topLevelItem ?? attachment;
  return { libraryID: item.libraryID, key: item.key, title: item.getDisplayTitle() || "Untitled" };
}

/** "Stein 1956", or the start of the title when there is no author. */
export function shortCitation(attachment: any): string {
  const item = attachment.topLevelItem ?? attachment;
  const creator = item.getField("firstCreator");
  const year = item.getField("year");
  return creator ? [creator, year].filter(Boolean).join(" ") : item.getDisplayTitle().slice(0, 30);
}

/** Loads a document once and keeps it in memory. Safe to call early to warm up. */
export function loadDocument(attachment: any): Promise<DocumentText> {
  const id = `${attachment.libraryID}-${attachment.key}`;
  let document = cache.get(id);
  if (!document) {
    document = readDocument(attachment);
    document.catch(() => cache.delete(id));
    cache.set(id, document);
    const oldest = cache.keys().next().value;
    if (cache.size > CACHE_SIZE && oldest) cache.delete(oldest);
  }
  return document;
}

async function readDocument(attachment: any): Promise<DocumentText> {
  const paper = paperOf(attachment);
  const document: DocumentText = {
    attachmentKey: attachment.key,
    title: paper.title,
    details: describeItem(attachment),
    pages: null,
    text: "",
    file: null,
  };
  try {
    if (attachment.isPDFAttachment()) document.pages = await readPages(attachment.id);
    else document.text = ((await attachment.attachmentText) ?? "").trim();
  } catch (error) {
    // For example a password-protected file. Selections and images still work.
    logError(error);
  }
  if (document.pages?.some((page) => page.trim()) || document.text) {
    const dir = textDir(paper);
    document.file = PathUtils.join(dir, `${attachment.key}.txt`);
    await IOUtils.makeDirectory(dir, { ignoreExisting: true, createAncestors: true });
    await IOUtils.writeUTF8(document.file, markPages(document));
  }
  return document;
}

/** Extracts the text of a PDF, one string per page. */
async function readPages(itemID: number): Promise<string[]> {
  const extract = (pages: number[] | null) => Zotero.PDFWorker.getFullText(itemID, pages, true);
  const { text, totalPages } = await extract(null);
  let pages: string[] = text.split("\f");
  // Zotero trims the result, which drops empty pages at both ends. Find out how
  // many are missing at the start, or every page number would be off.
  let leading = 0;
  while (pages.length + leading < totalPages && !(await extract([leading])).text) leading++;
  pages = [...Array<string>(leading).fill(""), ...pages];
  while (pages.length < totalPages) pages.push("");
  log(`Extracted ${totalPages} pages, ${text.length} characters`);
  return pages;
}

function describeItem(attachment: any): string {
  const item = attachment.topLevelItem ?? attachment;
  const field = (name: string): string => {
    try {
      return item.getField(name) || "";
    } catch {
      // Not every item type has every field.
      return "";
    }
  };
  const authors = item
    .getCreators()
    .map((creator: any) => [creator.firstName, creator.lastName].filter(Boolean).join(" "))
    .join(", ");
  const details: [string, string][] = [
    ["Title", item.getDisplayTitle()],
    ["Authors", authors],
    ["Published in", field("publicationTitle") || field("proceedingsTitle") || field("bookTitle") || field("publisher")],
    ["Date", field("date")],
    ["DOI", field("DOI")],
    ["Abstract", field("abstractNote")],
  ];
  if (attachment !== item) details.push(["Open file", attachment.getDisplayTitle()]);
  return details
    .filter(([, value]) => value)
    .map(([name, value]) => `${name}: ${value}`)
    .join("\n");
}
