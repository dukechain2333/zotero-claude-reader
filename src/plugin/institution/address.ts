// Understands the addresses with which university libraries open the pages of
// publishers for their members. Pure functions, covered by unit tests.
//
//   EZproxy     https://login.ezproxy.example.edu/login?url=<page>
//               shows the page at https://www-publisher-com.ezproxy.example.edu/
//   OpenAthens  https://go.openathens.net/redirector/example.edu?url=<page>
//   LibKey      https://libkey.io/libraries/123/<DOI>
//   WebVPN      https://webvpn.example.edu.cn/https/<encrypted host>/<path>
//               or https://www-publisher-com-443.webvpn.example.edu.cn/<path>

export interface LibraryAddress {
  /**
   * The address of a page, with {url} or {encodedUrl} where its own address
   * goes, {doi} for the DOI, or {name} and {path} for its host and the rest.
   * Empty when the user signs in on the website of the publisher.
   */
  template: string;
  /** The host names of pages that come through the library end with this. */
  domain?: string;
  /** Set if the library encrypts the host names in its addresses. */
  webvpn?: string;
}

/** What the setting contains when the user signs in on the websites of the publishers. */
export const DIRECT = "direct";

/** Publishers that nearly every library has. They show how an address was put together. */
const KNOWN_HOSTS = [
  "www.sciencedirect.com",
  "link.springer.com",
  "www.nature.com",
  "www.science.org",
  "ieeexplore.ieee.org",
  "dl.acm.org",
  "onlinelibrary.wiley.com",
  "www.jstor.org",
  "www.tandfonline.com",
  "journals.sagepub.com",
  "academic.oup.com",
  "www.cambridge.org",
  "pubs.acs.org",
  "pubs.rsc.org",
  "iopscience.iop.org",
  "journals.aps.org",
  "www.pnas.org",
  "www.cell.com",
  "www.thelancet.com",
  "www.nejm.org",
  "jamanetwork.com",
  "www.webofscience.com",
  "www.scopus.com",
  "search.proquest.com",
  "www.proquest.com",
  "search.ebscohost.com",
  "kns.cnki.net",
  "www.cnki.net",
  "doi.org",
];

/** The key of the most common WebVPN product. Hardly any university changes it. */
const WEBVPN_KEY = "wrdvpnisthebest!";
const WEBVPN_PATH = /^\/(https?)(?:-(\d+))?\/([0-9a-f]{32})([0-9a-f]+)(\/.*)?$/i;

/** Reads what the user has entered. Null if it is not clear how pages open through it. */
export function parseLibraryAddress(input: string): LibraryAddress | null {
  const text = input.trim().replace(/^[<"“]+|[>"”]+$/g, "");
  if (text === DIRECT) return { template: "" };
  const withPlaceholder = text
    .replace(/\{(?:url|rawurl)\}|\$@|%u(?![0-9a-f])|%s/i, "{url}")
    .replace(/\{encodedurl\}/i, "{encodedUrl}")
    .replace(/\{doi\}/i, "{doi}");
  const address = /^https?:\/\//i.test(withPlaceholder) ? withPlaceholder : `https://${withPlaceholder}`;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (!url.hostname.includes(".") && url.hostname !== "localhost") return null;
  return withTemplate(address, url) ?? fromPrefix(address, url) ?? fromLibKey(url) ?? fromExample(url) ?? fromHost(url);
}

function withTemplate(address: string, { hostname, pathname }: URL): LibraryAddress | null {
  if (address.includes("{doi}")) return { template: address };
  if (!/\{(?:url|encodedUrl)\}/.test(address)) return null;
  const mustEncode = !address.endsWith("{url}") || isEncoding(address, hostname);
  const template = mustEncode ? address.replace("{url}", "{encodedUrl}") : address;
  return { template, ...domainOf(hostname, /\/login\b/i.test(decodeURI(pathname))) };
}

/** An address such as …/login?url=, with or without a page after it. */
function fromPrefix(address: string, { hostname, pathname }: URL): LibraryAddress | null {
  const [, prefix] = /^([^?#]*\?(?:[^#]*&)?(?:q?url|dest|proxyurl|target|u)=)/i.exec(address) ?? [];
  if (!prefix) return null;
  // Nobody enters an address that ends this way unless a page belongs there.
  if (address !== prefix && !/login|proxy|redirect|auth|validate|gw\b/i.test(hostname + pathname)) return null;
  const placeholder = isEncoding(prefix, hostname) ? "{encodedUrl}" : "{url}";
  return { template: prefix + placeholder, ...domainOf(hostname, /\/login\b/i.test(pathname)) };
}

/** EZproxy takes everything after "url=" as it is, but wants the address after "qurl=" to be encoded. */
const isEncoding = (address: string, hostname: string) =>
  /[?&]qurl=/i.test(address) || /\bopenathens\.net$/i.test(hostname);

/** EZproxy shows the pages of publishers at names that end with its own one. */
function domainOf(hostname: string, isEZproxy: boolean): { domain?: string } {
  return isEZproxy && !/openathens\.net$/i.test(hostname) ? { domain: hostname.replace(/^login\./i, "") } : {};
}

function fromLibKey({ hostname, pathname }: URL): LibraryAddress | null {
  const [, id] = /^(?:www\.)?(?:libkey\.io|librarian\.libkey\.io)$/i.test(hostname)
    ? (/\/libraries\/(\d+)/.exec(pathname) ?? [])
    : [];
  return id ? { template: `https://libkey.io/libraries/${id}/{doi}` } : null;
}

/** The address of a page that the user has opened through the library. */
function fromExample(url: URL): LibraryAddress | null {
  const { origin, hostname, pathname, port, protocol } = url;
  if (WEBVPN_PATH.test(pathname)) return { template: `${origin}/{scheme}/{encryptedHost}{path}`, webvpn: origin };
  for (const known of KNOWN_HOSTS) {
    for (const name of [known, known.replaceAll("-", "--").replaceAll(".", "-")]) {
      if (!hostname.startsWith(`${name}.`) && !hostname.startsWith(`${name}-`)) continue;
      const rest = hostname.slice(name.length);
      const [, suffix = "", domain = ""] = /^(-[a-z0-9]+)?\.(.+)$/.exec(rest) ?? [];
      if (!domain.includes(".")) continue;
      // EZproxy only opens a page this way after it was asked for it by its own address.
      if (!suffix && !/vpn/i.test(domain)) return { template: `https://login.${domain}/login?url={url}`, domain };
      const names = name === known ? "{host}" : "{name}";
      return { template: `${protocol}//${names}${suffix}.${domain}${port && `:${port}`}{path}`, domain };
    }
  }
  return null;
}

/** Only the name of the server. The names that libraries give to it say what it is. */
function fromHost({ hostname, pathname, port, origin }: URL): LibraryAddress | null {
  if (/openathens\.net$/i.test(hostname)) {
    const [, organisation] = /\/redirector\/([^/?]+)/.exec(pathname) ?? [];
    return organisation ? { template: `https://go.openathens.net/redirector/${organisation}?url={encodedUrl}` } : null;
  }
  if (/^web-?vpn\d*\.|^vpn\d*\./i.test(hostname))
    return { template: `${origin}/{scheme}/{encryptedHost}{path}`, webvpn: origin };
  if (/\.idm\.oclc\.org$/i.test(hostname) || /(?:^|[.-])(?:ez|e|lib|library|z)?-?proxy\d*\b/i.test(hostname)) {
    // Only a proxy with a port of its own can still do without encryption.
    const server = port ? origin : `https://${hostname}`;
    return { template: `${server}/login?url={url}`, ...domainOf(hostname, true) };
  }
  return null;
}

/** Whether a page can only be opened with its DOI. */
export const needsDOI = ({ template }: LibraryAddress): boolean => template.includes("{doi}");

/** Where a page is when it is opened through the library. Null if that takes a DOI and there is none. */
export async function throughLibrary(
  { template }: LibraryAddress,
  { url, doi }: { url: string; doi?: string | undefined },
): Promise<string | null> {
  if (!template) return url;
  if (template.includes("{doi}")) return doi ? template.replace("{doi}", encodeDOI(doi)) : null;
  const { protocol, hostname, port, pathname, search } = new URL(url);
  const values: Record<string, string> = {
    url,
    encodedUrl: encodeURIComponent(url),
    scheme: protocol.slice(0, -1) + (port && `-${port}`),
    host: hostname,
    name: hostname.replaceAll("-", "--").replaceAll(".", "-"),
    path: pathname + search,
  };
  if (template.includes("{encryptedHost}"))
    values["encryptedHost"] = toHex(encode(WEBVPN_KEY)) + (await encryptHost(hostname));
  return template.replace(/\{(\w+)\}/g, (placeholder, name) => values[name] ?? placeholder);
}

/** The slash stays, because the services that take a DOI in a path expect it. */
const encodeDOI = (doi: string) => encodeURIComponent(doi).replaceAll("%2F", "/");

/** The address that a page has without the library. Null if it does not come through the library. */
export async function withoutLibrary({ domain, webvpn }: LibraryAddress, address: string): Promise<string | null> {
  const url = new URL(address);
  if (webvpn) {
    if (url.origin !== webvpn) return null;
    const [, scheme, port, , host, path = "/"] = WEBVPN_PATH.exec(url.pathname) ?? [];
    return host ? `${scheme}://${await decryptHost(host)}${port ? `:${port}` : ""}${path}${url.search}` : null;
  }
  if (!domain || !url.hostname.endsWith(`.${domain}`)) return null;
  const name = url.hostname.slice(0, -domain.length - 1);
  if (name === "login" || name === "www") return null;
  // Behind the name, some proxies say which port it was, or "s" for https.
  const host = name.includes(".")
    ? name
    : name.replace(/-(?:443|80|s)$/, "").replace(/--|-/g, (mark) => (mark === "-" ? "." : "-"));
  return host.includes(".") ? `https://${host}${url.pathname}${url.search}` : null;
}

/** The name of the library's own server. Pages can also come from names that end with it. */
export const serverOf = ({ template, domain }: LibraryAddress): string =>
  /^https?:\/\/([^/{}:]+)[/:]/.exec(template)?.[1] ?? domain ?? "";

/** Whether an address belongs to the library's own server, such as its sign-in page. */
export function isLibraryServer(library: LibraryAddress, address: string): boolean {
  const { domain, webvpn } = library;
  const { hostname, origin } = new URL(address);
  if (webvpn) return origin === webvpn;
  return hostname === serverOf(library) || hostname === domain || hostname === `login.${domain}`;
}

/** The best address among the links on a page of the library. */
export function findLibraryAddress(links: string[]): string | null {
  const patterns = [
    /^https?:\/\/[^/]*\/login\?(?:auth=\w+&)?q?url=/i,
    /^https?:\/\/go\.openathens\.net\/redirector\/[^/?]+\?url=/i,
    /^https?:\/\/(?:www\.)?libkey\.io\/libraries\/\d+/i,
  ];
  for (const pattern of patterns) {
    const counts = new Map<string, number>();
    for (const link of links) {
      const prefix = pattern.exec(link)?.[0];
      if (prefix) counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    }
    const [best] = [...counts].sort(([, a], [, b]) => b - a);
    if (best) return best[0];
  }
  return null;
}

// AES-128 in CFB mode, which the Web Crypto API does not have. It only needs
// the encryption of single blocks, and counter mode does that.

const BLOCK = 16;
const encode = (text: string) => new TextEncoder().encode(text);
const toHex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));

async function applyCFB(input: Uint8Array, isEncrypted: boolean): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encode(WEBVPN_KEY), "AES-CTR", false, ["encrypt"]);
  const output = new Uint8Array(input.length);
  let previous = encode(WEBVPN_KEY);
  for (let start = 0; start < input.length; start += BLOCK) {
    const options = { name: "AES-CTR", counter: previous, length: 128 };
    const mask = new Uint8Array(await crypto.subtle.encrypt(options, key, new Uint8Array(BLOCK)));
    const block = input.slice(start, start + BLOCK);
    output.set(
      block.map((byte, index) => byte ^ mask[index]!),
      start,
    );
    previous = new Uint8Array(BLOCK);
    previous.set(isEncrypted ? block : output.slice(start, start + BLOCK));
  }
  return output;
}

const encryptHost = async (host: string) => toHex(await applyCFB(encode(host), false));
const decryptHost = async (hex: string) => new TextDecoder().decode(await applyCFB(fromHex(hex), true));
