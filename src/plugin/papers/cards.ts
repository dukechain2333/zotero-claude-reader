// What the buttons on the card of a paper do.

import { pageOfPaper } from "../../shared/links.ts";
import type { PaperCard } from "../../shared/types.ts";
import type { Place } from "../conversations/tools.ts";
import { LibraryAccess, libraryAddress, lookForFile } from "../institution/access.ts";
import { showItems } from "../library/view.ts";
import { openFile } from "../reader/view.ts";
import { attachFile, fileOf } from "./files.ts";
import { hasFile, inParallel, itemId, itemOf, paperOf, setStatus, shelve, statusOf } from "./shelf.ts";

/** Adds papers with their PDFs, or gets the PDFs of those that are in the library. The cards show what went wrong. */
export async function addPapers(cards: PaperCard[], place: Place): Promise<void> {
  const address = libraryAddress();
  // The user has just clicked, so there is no need to ask whether they want to sign in.
  const access = address && new LibraryAccess(address, { isStopped: () => false, askToSignIn: async () => true });
  try {
    await inParallel(cards, async (card) => {
      const item = itemOf(card, place.libraryID);
      // Under this id, the item stays in the collections that it is in.
      const wanted = item ? { id: itemId(item), title: card.title } : card;
      await shelve(wanted, { place, files: { access } }).catch(() => {});
    });
  } finally {
    access?.end();
  }
}

function requireItem(card: PaperCard, { libraryID }: Place): any {
  const item = itemOf(card, libraryID);
  if (!item) throw new Error("This paper is no longer in your library.");
  return item;
}

export async function openPaper(card: PaperCard, place: Place): Promise<void> {
  const item = requireItem(card, place);
  const file = await fileOf(item);
  if (file) await openFile(file.id);
  else await showItems([item]);
}

/** Opens the web page of a paper in the user's browser. */
export function openPaperPage(card: PaperCard, place: Place): void {
  const item = itemOf(card, place.libraryID);
  const url = pageOfPaper(card.id) || (item && (pageOfPaper(paperOf(item).id) || item.getField("url")));
  if (!url) throw new Error("This paper has no web page.");
  Zotero.launchURL(url);
}

/** Lets the user look for the PDF in the window of their library, and adds the one that they open there. */
export async function findFileWithUser(card: PaperCard, place: Place): Promise<void> {
  const address = libraryAddress();
  if (!address) throw new Error("Enter the address of your library in the settings first.");
  const item = requireItem(card, place);
  const { problem } = statusOf(card, place.libraryID);
  setStatus(card.id, { activity: "Open the PDF in the other window…" });
  try {
    const file = await lookForFile(address, item);
    if (file && !(await fileOf(item))) await attachFile(item, file);
  } finally {
    setStatus(card.id, problem && !hasFile(item) ? { problem } : null);
  }
}
