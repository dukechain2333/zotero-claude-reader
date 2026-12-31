// Finds the PDFs of papers and adds them to their items.

import { errorMessage, logError, newId } from "../env.ts";
import { isLibraryServer, withoutLibrary } from "../institution/address.ts";
import { type LibraryAccess, libraryAddress } from "../institution/access.ts";
import type { CaughtFile } from "../institution/page.ts";
import { saveOptions } from "../notes/library.ts";
import { parseIdentifier } from "./identifiers.ts";

/** The file of a paper that the user would open. Null if it has none. */
export async function fileOf(item: any): Promise<any> {
  if (item.isAttachment()) return item;
  const files: any[] = await item.getBestAttachments();
  return files.find((file) => file.isPDFAttachment() || file.isEPUBAttachment()) ?? null;
}

export interface FileSearch {
  /** An address at which a service has found the PDF. */
  pdf?: string | undefined;
  /** The way to the user's library. Null if there is none. */
  access: LibraryAccess | null;
  onActivity(activity: string): void;
}

/** Looks where everybody can read a paper, and then in the user's library. The user sees the problem on a card. */
export async function findFile(
  item: any,
  { pdf, access, onActivity }: FileSearch,
): Promise<{ file: any } | { problem: string }> {
  const existing = await fileOf(item);
  if (existing) return { file: existing };
  if (!Zotero.Libraries.get(item.libraryID).filesEditable) return { problem: "Files cannot be added to this library." };

  onActivity("Looking for the PDF…");
  const arxiv = [item.getField("DOI"), item.getField("url"), item.getField("archiveID")]
    .map((text) => parseIdentifier(text ?? ""))
    .find((identifier) => identifier?.kind === "arxiv");
  const { Attachments } = Zotero;
  try {
    const known = [arxiv ? `https://arxiv.org/pdf/${arxiv.value}` : "", pdf ?? ""].filter(Boolean);
    const file = await Attachments.addFileFromURLs(item, [
      ...known.map((url) => ({ url, accessMethod: "oa" })),
      ...Attachments.getFileResolvers(item),
    ]);
    if (file) return { file };
  } catch (error) {
    logError(error);
  }
  if (!access) return { problem: "There is no free PDF." };
  onActivity("Looking in your university’s library…");
  try {
    return { file: await attachFile(item, await access.getFile(item)) };
  } catch (error) {
    logError(error);
    return { problem: `There is no free PDF. ${errorMessage(error)}` };
  }
}

/** Adds a PDF that was downloaded, the way Zotero does it for the ones that it finds itself. */
export async function attachFile(item: any, { data, url }: CaughtFile): Promise<any> {
  const path = PathUtils.join(Zotero.getTempDirectory().path, `${newId()}.pdf`);
  await IOUtils.write(path, data);
  const title = Zotero.getString("attachment.fullText");
  const attachment = await Zotero.Attachments.importFromFile({
    file: path,
    moveFile: true,
    parentItemID: item.id,
    title,
    fileBaseName: Zotero.Attachments.getFileBaseNameFromItem(item, { attachmentTitle: title }),
    contentType: "application/pdf",
    saveOptions: saveOptions(),
  });
  const source = await publicAddress(url);
  if (source) {
    attachment.setField("url", source);
    await attachment.saveTx(saveOptions());
  }
  return attachment;
}

/** The address without the library in it, which would be useless for everybody else. */
async function publicAddress(url: string): Promise<string | null> {
  const address = libraryAddress();
  if (!address?.template) return url;
  const original = await withoutLibrary(address, url);
  return original ?? (isLibraryServer(address, url) ? null : url);
}
