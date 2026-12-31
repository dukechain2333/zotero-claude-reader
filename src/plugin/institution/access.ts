// Gets articles through the user's library, one after the other and at the
// speed of a person. The user signs in themself when it is necessary.

import { log, logError } from "../env.ts";
import { findDOI } from "../papers/identifiers.ts";
import { prefs } from "../prefs.ts";
import {
  isLibraryServer,
  type LibraryAddress,
  needsDOI,
  parseLibraryAddress,
  throughLibrary,
  withoutLibrary,
} from "./address.ts";
import { type CaughtFile, delay, HiddenPage } from "./page.ts";
import { describePage, judge, linksOf, type PageContent, pdfLinks } from "./page-content.ts";
import { visitLibrary } from "./window.ts";

/** Publishers lock out whole universities when somebody downloads many articles in a row. */
const PAUSE_MS = 3000;
const MAX_ARTICLES = 20;
const MAX_CANDIDATES = 3;
const REQUEST_LIMIT_MS = 10_000;

/** The library from the settings. Null if there is none. */
export const libraryAddress = (): LibraryAddress | null => parseLibraryAddress(prefs.libraryAddress);

interface Article {
  url: string;
  doi?: string;
}

/** Where the publisher shows an article. Null if nothing says where that is. */
async function articleOf(item: any, needsLanding: boolean): Promise<Article | null> {
  const url: string = item.getField("url");
  const doi = findDOI([item.getField("DOI"), item.getField("extra"), url].join(" ")) ?? undefined;
  if (doi && !doi.startsWith("10.48550/")) {
    const address = await addressOfDOI(doi);
    if (address) return { url: needsLanding ? await followRedirects(address) : address, doi };
  }
  return /^https?:/.test(url) ? { url } : null;
}

/** Libraries give access to the websites of publishers, but often not to doi.org. */
async function addressOfDOI(doi: string): Promise<string | null> {
  try {
    const request = await Zotero.HTTP.request("GET", `https://doi.org/api/handles/${encodeURI(doi)}?type=URL`, {
      responseType: "json",
      timeout: REQUEST_LIMIT_MS,
    });
    return request.response.values?.[0]?.data?.value ?? null;
  } catch (error) {
    logError(error);
    return null;
  }
}

async function followRedirects(url: string): Promise<string> {
  // This page only leads on with a script.
  const [, elsevier] = /^https?:\/\/linkinghub\.elsevier\.com\/retrieve\/pii\/(\w+)/i.exec(url) ?? [];
  if (elsevier) return `https://www.sciencedirect.com/science/article/pii/${elsevier}`;
  try {
    const request = await Zotero.HTTP.request("HEAD", url, { successCodes: false, timeout: REQUEST_LIMIT_MS });
    return request.responseURL || url;
  } catch {
    return url;
  }
}

/** Only one article at a time, whoever asks for it. */
let queue: Promise<unknown> = Promise.resolve();

function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => {}).then(() => delay(PAUSE_MS));
  return result;
}

export interface LibraryUser {
  isStopped(): boolean;
  /** Asks the user to sign in at a website. Resolves to false if they do not want to. */
  askToSignIn(host: string, title: string): Promise<boolean>;
}

/** The way to an article. */
interface Way {
  item: any;
  /** The article at the publisher. */
  target: string;
  /** The article through the library. */
  url: string;
}

const DECLINED = "The sign-in was skipped.";

/**
 * The way to the library for one answer, or for one click of the user. The
 * errors say why something did not work, both to the user and to Claude.
 */
export class LibraryAccess {
  readonly address: LibraryAddress;
  private user: LibraryUser;
  private count = 0;
  private isDeclined = false;
  /** The page that Claude is looking at. */
  private browsing: { item: any; page: HiddenPage; links: string[] } | null = null;

  constructor(address: LibraryAddress, user: LibraryUser) {
    this.address = address;
    this.user = user;
  }

  /** Gets the PDF of an item. */
  getFile(item: any): Promise<CaughtFile> {
    return this.inTurn(async () => {
      const way = await this.wayTo(item);
      const page = new HiddenPage();
      try {
        const found = await this.fetch(page, way);
        if (found) return found;
        if (!this.address.template) {
          // Only the user can tell whether they have access on the website of a publisher.
          const file = (await this.visit(way, way.url, true)) ?? (await this.fetch(page, way));
          if (file) return file;
        }
        throw new Error("The article is there, but its PDF was not found. The library may not subscribe to it.");
      } finally {
        page.destroy();
      }
    });
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    return inTurn(async () => {
      if (this.user.isStopped()) throw new Error("The answer was stopped.");
      if (this.isDeclined && this.address.template) throw new Error(DECLINED);
      if (++this.count > MAX_ARTICLES) {
        throw new Error(
          `At most ${MAX_ARTICLES} pages of the library can be opened at a time, so that it does not block the access.`,
        );
      }
      return work();
    });
  }

  private async wayTo(item: any): Promise<Way> {
    const article = await articleOf(item, Boolean(this.address.template) && !needsDOI(this.address));
    if (!article) throw new Error("Neither a DOI nor a web address leads to this article.");
    const url = await throughLibrary(this.address, article);
    if (!url) throw new Error("The library needs a DOI to find an article, and this item has none.");
    return { item, target: article.url, url };
  }

  private async fetch(page: HiddenPage, way: Way): Promise<CaughtFile | null> {
    const reached = await this.reach(page, way);
    return "file" in reached ? reached.file : this.findPDF(page, reached.content);
  }

  /** Goes to an article, and lets the user sign in if that is necessary. */
  private async reach(page: HiddenPage, way: Way): Promise<{ content: PageContent } | { file: CaughtFile }> {
    for (let hasSignedIn = false; ; hasSignedIn = true) {
      const content = await this.open(page, way.url);
      if (page.file) return { file: page.file };
      if (!content) throw new Error("The page of the article did not load.");
      const arrival = await judge(this.address, way.target, content);
      log(`Library: ${arrival} at ${new URL(content.url).hostname}`);
      if (arrival === "article") return { content };
      if (arrival === "refused") throw new Error(`The library gives no access to ${new URL(way.target).hostname}.`);
      if (hasSignedIn) throw new Error("The website asks to sign in again, so the sign-in did not work.");
      const file = await this.visit(way, content.url, false);
      if (file) return { file };
    }
  }

  /** Sends the user to the website. Returns the PDF if they have opened it there. */
  private async visit(way: Way, address: string, stays: boolean): Promise<CaughtFile | null> {
    const title = way.item.getDisplayTitle();
    if (this.isDeclined || !(await this.user.askToSignIn(new URL(address).hostname, title))) {
      this.isDeclined = true;
      throw new Error(DECLINED);
    }
    const result = await visitLibrary({ url: way.url, target: way.target, address: this.address, title, stays });
    if (this.user.isStopped()) throw new Error("The answer was stopped.");
    if (typeof result === "object") return result.file;
    if (result === "closed" && !stays) throw new Error("The window was closed before the article appeared.");
    return null;
  }

  private async open(page: HiddenPage, url: string): Promise<PageContent | null> {
    try {
      await page.open(url);
      return page.file ? null : await page.read();
    } catch (error) {
      logError(error);
      return null;
    }
  }

  /** Tries the links on the page of an article that can be its PDF. */
  private async findPDF(page: HiddenPage, content: PageContent): Promise<CaughtFile | null> {
    const direct = pdfLinks(content);
    const tried = new Set<string>();
    const attempt = async (links: string[], from: string, depth: number): Promise<CaughtFile | null> => {
      for (const link of links.slice(0, MAX_CANDIDATES)) {
        if (tried.has(link) || this.user.isStopped()) continue;
        tried.add(link);
        const url = await this.viaLibrary(link);
        const file = await download(url, from);
        if (file) return file;
        // Some links lead to a page that shows the PDF in a frame, or only after a script has run.
        const next = await this.open(page, url);
        if (page.file) return page.file;
        const found = next && depth === 0 ? await attempt(pdfLinks(next), next.url, 1) : null;
        if (found) return found;
      }
      return null;
    };
    const translated = direct.length ? [] : await page.findPDFs();
    const found = await attempt([...direct, ...translated], content.url, 0);
    if (found || !direct.length) return found;
    // Trying the links has led away from the article.
    await this.open(page, content.url);
    return attempt(await page.findPDFs(), content.url, 0);
  }

  /** Pages from the library can still contain addresses at the publisher itself. */
  private async viaLibrary(url: string): Promise<string> {
    const { address } = this;
    const isRewritten = Boolean(address.domain || address.webvpn);
    if (!isRewritten || isLibraryServer(address, url) || (await withoutLibrary(address, url))) return url;
    return (await throughLibrary(address, { url })) ?? url;
  }

  /**
   * Shows Claude the page of an article in the library, or the page behind one
   * of the links that it has seen there.
   */
  browse(item: any, link?: number): Promise<{ text: string } | { file: CaughtFile }> {
    return this.inTurn(async () => {
      if (link === undefined || this.browsing?.item !== item) {
        const way = await this.wayTo(item);
        this.end();
        const page = new HiddenPage();
        this.browsing = { item, page, links: [] };
        const reached = await this.reach(page, way);
        return "file" in reached ? reached : this.describe(reached.content);
      }
      const { page, links } = this.browsing!;
      const url = links[link - 1];
      if (!url) throw new Error(`There is no link ${link} on the page. There are ${links.length}.`);
      const content = await this.open(page, url);
      if (page.file) return { file: page.file };
      if (!content) throw new Error("The page did not load.");
      return this.describe(content);
    });
  }

  private describe(content: PageContent): { text: string } {
    const links = linksOf(content);
    this.browsing!.links = links.map(({ url }) => url);
    return { text: describePage(content, links) };
  }

  end(): void {
    this.browsing?.page.destroy();
    this.browsing = null;
  }
}

/** Lets the user look for the PDF themself in the window of the library. */
export async function lookForFile(address: LibraryAddress, item: any): Promise<CaughtFile | null> {
  const article = await articleOf(item, Boolean(address.template) && !needsDOI(address));
  const url = article && (await throughLibrary(address, article));
  if (!url) throw new Error("This paper has neither a DOI nor a web address.");
  const result = await visitLibrary({ url, target: article.url, address, title: item.getDisplayTitle(), stays: true });
  return typeof result === "object" ? result.file : null;
}

/** Downloads a file with the cookies from the user's sign-in. Null if it is not a PDF. */
async function download(url: string, referrer: string): Promise<CaughtFile | null> {
  try {
    const request = await Zotero.HTTP.request("GET", url, {
      responseType: "arraybuffer",
      headers: { Referer: referrer },
      timeout: 60_000,
      errorDelayMax: 0,
    });
    const data = new Uint8Array(request.response);
    return isPDF(data) ? { data, url: request.responseURL || url } : null;
  } catch (error) {
    log(`Library: no PDF at ${new URL(url).hostname}: ${error}`);
    return null;
  }
}

/** Some files have a few other bytes in front. */
const isPDF = (data: Uint8Array) => new TextDecoder("latin1").decode(data.slice(0, 1024)).includes("%PDF-");
