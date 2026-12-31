// Finds out how the user's library opens articles, from what they enter in the
// settings: the name of their university, the address of its library or proxy,
// or the address of an article that they have opened through the library.

import { logError } from "../env.ts";
import { findLibraryAddress, type LibraryAddress, parseLibraryAddress, throughLibrary } from "./address.ts";
import { HiddenPage } from "./page.ts";
import { findByName, findBySite, type University } from "./universities.ts";
import { visitLibrary } from "./window.ts";

/** The names and proxies of about 1,500 universities. */
const LIST_URL = "https://libproxy-db.org/proxies.json";
const LIMIT_MS = 15_000;

/** Many libraries only link to their proxy from the page with their databases. */
const DATABASES =
  /databases|\ba\s*[-–]\s*z\b|e-?resources|electronic resources|e-?journals|datenbanken|bases de datos|bases de données|数据库|电子资源|データベース/i;
const MAX_PAGES = 3;

/** Nearly every library has access to this article. */
const EXAMPLE = { url: "https://www.nature.com/articles/171737a0", doi: "10.1038/171737a0" };

let list: Promise<University[]> | null = null;

function loadUniversities(): Promise<University[]> {
  if (!list) {
    list = (async () => {
      const { response } = await Zotero.HTTP.request("GET", LIST_URL, { responseType: "json", timeout: LIMIT_MS });
      return response.filter(({ name, url }: any) => typeof name === "string" && parseLibraryAddress(String(url)));
    })();
    list.catch(() => (list = null));
  }
  return list;
}

/** The libraries that the user can mean, with addresses that parseLibraryAddress understands. */
export async function findLibraries(input: string): Promise<University[]> {
  const text = input.trim();
  if (parseLibraryAddress(text)) return [{ name: text, url: text }];
  const isAddress = /^(?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+(?:[:/?#]\S*)?$/i.test(text);
  if (!isAddress) return findByName(await loadUniversities(), text);

  const address = /^https?:/i.test(text) ? text : `https://${text}`;
  try {
    const known = findBySite(await loadUniversities(), address);
    if (known.length) return known;
  } catch (error) {
    logError(error);
  }
  const found = await searchWebsite(address);
  return found ? [{ name: new URL(address).hostname, url: found }] : [];
}

/** Looks for links that go through the library's proxy, first on its home page. */
async function searchWebsite(address: string): Promise<string | null> {
  const page = new HiddenPage();
  try {
    const seen = new Set<string>();
    const search = async (url: string, isHome: boolean): Promise<string | null> => {
      seen.add(url);
      await page.open(url);
      const content = await page.read();
      const links = [...content.document.querySelectorAll("a[href], form[action]")].flatMap((element) => {
        const target = element.getAttribute("href") ?? element.getAttribute("action")!;
        return URL.canParse(target, content.url)
          ? { text: element.textContent ?? "", url: new URL(target, content.url).href }
          : [];
      });
      const found = findLibraryAddress(links.map((link) => link.url));
      if (found || !isHome) return found;
      const others = links.filter(
        (link) => DATABASES.test(link.text) && /^https?:/.test(link.url) && !seen.has(link.url),
      );
      for (const next of new Set(others.map((link) => link.url).slice(0, MAX_PAGES))) {
        const foundThere = await search(next, false);
        if (foundThere) return foundThere;
      }
      return null;
    };
    return await search(address, true);
  } finally {
    page.destroy();
  }
}

/** The same address with encryption, if the library offers that. Nobody should send a password without it. */
export async function preferHTTPS(address: string): Promise<string> {
  if (!/^http:/i.test(address)) return address;
  const secure = address.replace(/^http:/i, "https:");
  try {
    const { status } = await Zotero.HTTP.request("HEAD", new URL(secure).origin, {
      successCodes: false,
      timeout: LIMIT_MS,
    });
    // Without a connection, there is no status.
    return status ? secure : address;
  } catch {
    return address;
  }
}

/** Lets the user sign in now instead of when an article needs it. Resolves to false if they did not. */
export async function signIn(address: LibraryAddress): Promise<boolean> {
  const url = await throughLibrary(address, EXAMPLE);
  const visit = { url: url!, target: EXAMPLE.url, address, title: "Sign In to Your Library", stays: false };
  return (await visitLibrary(visit)) !== "closed";
}
