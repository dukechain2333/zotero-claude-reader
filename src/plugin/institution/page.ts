// Loads pages without showing them, with the cookies that Zotero has from the
// user's own sign-in, and catches the PDFs that they open.

import { logError } from "../env.ts";
import type { PageContent } from "./page-content.ts";

const { HiddenBrowser } = ChromeUtils.importESModule("chrome://zotero/content/HiddenBrowser.mjs");
const { RemoteTranslate } = ChromeUtils.importESModule("chrome://zotero/content/RemoteTranslate.mjs");

/** Pages that lead from one address to the next can take a while. */
const LIMIT_MS = 40_000;
/** How long an address has to stay the same before it counts as the last one. */
const STABLE_MS = 1500;
const TRANSLATE_LIMIT_MS = 20_000;

export interface CaughtFile {
  data: Uint8Array;
  url: string;
}

export const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Catches the PDFs that a browser element opens, and that Zotero would otherwise offer to save. */
export function catchPDFs(browser: any, onFile: (file: CaughtFile) => void): () => void {
  const handlers = {
    onContent: async (blob: Blob, name: string, _type: string, channel: any): Promise<boolean> => {
      if (elementOf(channel) !== browser) return false;
      onFile({ data: new Uint8Array(await blob.arrayBuffer()), url: name });
      return true;
    },
  };
  Zotero.MIMETypeHandler.addHandlers("application/pdf", handlers, true);
  return () => Zotero.MIMETypeHandler.removeHandlers("application/pdf", handlers);
}

/** The browser element that a request belongs to, also when it is for a frame in the page. */
function elementOf(channel: any): any {
  const { targetBrowsingContext, browsingContext } = channel.loadInfo ?? {};
  return (targetBrowsingContext ?? browsingContext)?.top?.embedderElement ?? null;
}

export async function readPage(browser: any): Promise<PageContent> {
  const actor = browser.browsingContext.currentWindowGlobal.getActor("PageData");
  const [title, html] = await Promise.all([actor.sendQuery("title"), actor.sendQuery("documentHTML")]);
  return { url: browser.currentURI.spec, title, document: new DOMParser().parseFromString(html, "text/html") };
}

export class HiddenPage {
  /** The PDF that the last address has led to. */
  file: CaughtFile | null = null;
  private hidden: any = new HiddenBrowser({ allowJavaScript: true });
  private stopCatching: (() => void) | null = null;

  /** Goes to an address and waits until it does not lead any further. */
  async open(url: string): Promise<void> {
    await this.hidden._createdPromise;
    this.stopCatching ??= catchPDFs(this.hidden._browser, (file) => (this.file = file));
    this.file = null;
    // Nothing to see here when the address is a PDF, so this is no failure.
    await this.hidden.load(url);
    await this.settle();
  }

  private async settle(): Promise<void> {
    const deadline = Date.now() + LIMIT_MS;
    let address = "";
    let since = Date.now();
    while (Date.now() < deadline && !this.file) {
      const isReady = this.hidden.waitForDocument({ allowInteractiveAfter: 3000 }).catch(() => {});
      await Promise.race([isReady, delay(5000)]);
      const current: string = this.hidden.currentURI.spec;
      if (current !== address) {
        address = current;
        since = Date.now();
      } else if (Date.now() - since >= STABLE_MS) {
        return;
      }
      await delay(250);
    }
  }

  read(): Promise<PageContent> {
    return readPage(this.hidden._browser);
  }

  /** The PDF of the article, according to Zotero's translators, which know the pages of many publishers. */
  async findPDFs(): Promise<string[]> {
    const [item] = await this.translate();
    return (item?.attachments ?? [])
      .filter(({ url, mimeType }: any) => url && mimeType === "application/pdf")
      .map(({ url }: any) => String(url));
  }

  /** Lets Zotero's translators read the page. Returns nothing for lists of articles. */
  async translate(): Promise<any[]> {
    const translation = new RemoteTranslate({ disableErrorReporting: true });
    try {
      const run = async (): Promise<any[]> => {
        await translation.setBrowser(this.hidden._browser);
        const [translator] = (await translation.detect()) ?? [];
        if (!translator || translator.itemType === "multiple") return [];
        return (await translation.translate({ libraryID: false })) ?? [];
      };
      return await Promise.race([run(), delay(TRANSLATE_LIMIT_MS).then(() => [])]);
    } catch (error) {
      logError(error);
      return [];
    } finally {
      translation.dispose?.();
    }
  }

  destroy(): void {
    this.stopCatching?.();
    this.hidden.destroy();
  }
}
