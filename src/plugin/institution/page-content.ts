// Understands the pages of libraries and publishers. Pure functions, covered
// by unit tests. page.ts loads the pages.

import { isLibraryServer, type LibraryAddress, needsDOI, withoutLibrary } from "./address.ts";

export interface PageContent {
  url: string;
  title: string;
  document: Document;
}

/**
 * Where an attempt to open an article has led to:
 * - "article": to the publisher
 * - "sign-in": to a page that needs the user
 * - "refused": to a message that the library does not give access to this website
 */
export type Arrival = "article" | "sign-in" | "refused";

const REFUSAL =
  /administrator must first authorize|needhost|not (?:been )?configured for (?:remote|proxy|off-campus) access/i;
const SIGN_IN_ADDRESS =
  /\b(?:log-?in|sign-?in|sso|shibboleth|idp|cas|adfs|saml2?|wayf|oauth2?|authn?|auth|duosecurity|okta|microsoftonline|openathens)\b/i;
/** Websites ask people to prove that they are no robots. Only the user can do that. */
const CHALLENGE =
  /just a moment|(?:checking|verifying) (?:that )?you|are you (?:a )?(?:human|robot)|verify (?:that )?you are (?:a )?human|security (?:check|verification)|captcha/i;
/** Real articles are longer, even if they are about robots. */
const MAX_CHALLENGE = 2000;

/** Endings of names that belong to many websites. OCLC runs the proxies of libraries under the last one. */
const SHARED_ENDINGS = /\.(?:(?:ac|co|com|edu|gov|net|org)\.\w+|idm\.oclc\.org|[\w-]+)$/;

/** The part of an address that stands for the whole website, such as "nature.com" for "https://idp.nature.com/". */
export function siteOf(url: string): string {
  const { hostname } = new URL(url);
  const [ending = ""] = SHARED_ENDINGS.exec(hostname) ?? [];
  return (
    hostname
      .slice(0, hostname.length - ending.length)
      .split(".")
      .at(-1) + ending
  );
}

/** "www.nature.com" and "idp.nature.com" are the same website. */
export const isSameSite = (a: string, b: string): boolean => siteOf(a) === siteOf(b);

function visibleText({ document }: PageContent): string {
  const body = document.body?.cloneNode(true) as HTMLElement | undefined;
  for (const element of body?.querySelectorAll("script, style, noscript, svg, template") ?? []) element.remove();
  return (body?.textContent ?? "").replace(/\s+/g, " ").trim();
}

export async function judge(address: LibraryAddress, target: string, page: PageContent): Promise<Arrival> {
  const { url, title, document } = page;
  if (!/^https?:/.test(url)) return "sign-in";
  const text = `${title}\n${visibleText(page)}`;
  const isRewritten = Boolean(await withoutLibrary(address, url));
  if (REFUSAL.test(text) && !isRewritten) return "refused";
  if (text.length < MAX_CHALLENGE && CHALLENGE.test(text)) return "sign-in";
  if (isRewritten) return "article";
  const { hostname } = new URL(url);
  // Services that take a DOI answer with a list of ways to the article, and that is a page to look at.
  if (isLibraryServer(address, url) && !needsDOI(address)) return "sign-in";
  if (isSameSite(url, target) && !SIGN_IN_ADDRESS.test(address.template ? hostname : url)) return "article";
  return document.querySelector('input[type="password"]') || SIGN_IN_ADDRESS.test(url) ? "sign-in" : "article";
}

const NOT_THE_ARTICLE =
  /suppl|appendix|cover-?letter|reviewer|checklist|permission|terms|privacy|policy|guide|brochure|\bmmc\d/i;
const PDF_ADDRESS =
  /\.pdf(?:$|[?#])|\/pdf(?:ft|direct|extended|plus|viewer)?(?:$|[/?#])|\/e?pdf\/|stamp\/stamp\.jsp|article-pdf|[?&](?:type|format|mime)=(?:application\/)?pdf/i;
const PDF_TEXT = /\bpdf\b|full[- ]?text|全文|下载/i;

/** The addresses at which the PDF of the article may be, the most likely one first. */
export function pdfLinks({ url, document }: PageContent): string[] {
  const found = new Set<string>();
  const add = (address: string | null | undefined) => {
    if (!address) return;
    try {
      const { protocol, href } = new URL(address, url);
      if (/^https?:$/.test(protocol) && href !== url) found.add(href);
    } catch {
      // Some pages have links that are none.
    }
  };
  for (const meta of document.querySelectorAll('meta[name="citation_pdf_url"], meta[name="wkhealth_pdf_url"]'))
    add(meta.getAttribute("content"));
  for (const link of document.querySelectorAll('link[type="application/pdf"]')) add(link.getAttribute("href"));
  for (const frame of document.querySelectorAll("iframe[src], embed[src], object[data]")) {
    const address = frame.getAttribute("src") ?? frame.getAttribute("data") ?? "";
    if (PDF_ADDRESS.test(address) || frame.getAttribute("type") === "application/pdf") add(address);
  }
  const ranked: { address: string; score: number }[] = [];
  for (const link of document.querySelectorAll("a[href]")) {
    const address = link.getAttribute("href")!;
    const text = `${link.textContent} ${link.getAttribute("title") ?? ""} ${link.getAttribute("aria-label") ?? ""}`;
    if (NOT_THE_ARTICLE.test(address) || NOT_THE_ARTICLE.test(text)) continue;
    const score = (PDF_ADDRESS.test(address) ? 2 : 0) + (PDF_TEXT.test(text) ? 1 : 0);
    if (score >= 2) ranked.push({ address, score });
  }
  for (const { address } of ranked.sort((a, b) => b.score - a.score)) add(address);
  return [...found];
}

export interface PageLink {
  text: string;
  url: string;
}

const MAX_LINKS = 120;
const MAX_TEXT = 6000;
/** Pages that would end the user's session, or that cost money. */
const FORBIDDEN_LINK = /log-?out|sign-?out|abmelden|退出|注销|checkout|\/cart\b|purchase|\bbuy\b/i;

/** The links on a page that lead to other pages. */
export function linksOf({ url, document }: PageContent): PageLink[] {
  const links = new Map<string, PageLink>();
  for (const link of document.querySelectorAll("a[href]")) {
    const text = (
      link.textContent?.trim() ||
      link.getAttribute("title") ||
      link.getAttribute("aria-label") ||
      ""
    ).replace(/\s+/g, " ");
    try {
      const target = new URL(link.getAttribute("href")!, url);
      target.hash = "";
      const isUseful = text && /^https?:$/.test(target.protocol) && target.href !== url;
      if (!isUseful || FORBIDDEN_LINK.test(target.href) || FORBIDDEN_LINK.test(text) || links.has(target.href))
        continue;
      links.set(target.href, { text: text.slice(0, 100), url: target.href });
    } catch {
      // Some pages have links that are none.
    }
  }
  return [...links.values()].slice(0, MAX_LINKS);
}

/** What Claude gets to know of a page: its text and its links, but not their addresses, which can be long. */
export function describePage(page: PageContent, links: PageLink[]): string {
  const text = visibleText(page);
  const hostOf = (url: string) => new URL(url).hostname;
  return [
    `Page: ${page.title || "(no title)"}, at ${hostOf(page.url)}`,
    `<text>\n${text.slice(0, MAX_TEXT)}${text.length > MAX_TEXT ? "…" : ""}\n</text>`,
    "<links>",
    ...links.map((link, index) => `${index + 1}. ${link.text} (${hostOf(link.url)})`),
    "</links>",
  ].join("\n");
}
