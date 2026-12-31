import assert from "node:assert/strict";
import { test } from "node:test";
import { DOMParser } from "linkedom";
import { parseLibraryAddress } from "../../src/plugin/institution/address.ts";
import {
  describePage,
  isSameSite,
  judge,
  linksOf,
  type PageContent,
  pdfLinks,
} from "../../src/plugin/institution/page-content.ts";
import { findByName, findBySite } from "../../src/plugin/institution/universities.ts";

const page = (url: string, body: string, head = "", title = "Page"): PageContent => ({
  url,
  title,
  document: new DOMParser().parseFromString(
    `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`,
    "text/html",
  ) as unknown as Document,
});

const proxy = parseLibraryAddress("https://login.ezproxy.example.edu/login?url=")!;
const direct = parseLibraryAddress("direct")!;
const TARGET = "https://www.nature.com/articles/nature12373";
const article = "<p>Nanometre-scale thermometry in a living cell</p>".repeat(60);

test("names of the same website are recognized", () => {
  assert.ok(isSameSite("https://idp.nature.com/x", "https://www.nature.com/y"));
  assert.ok(isSameSite("https://library.ox.ac.uk/", "https://ezproxy.ox.ac.uk/"));
  assert.ok(!isSameSite("https://www.ucl.ac.uk/", "https://www.ox.ac.uk/"));
  assert.ok(isSameSite("https://login.smith.idm.oclc.org/", "https://smith.idm.oclc.org/login"));
  assert.ok(!isSameSite("https://smith.idm.oclc.org/", "https://york.idm.oclc.org/"));
});

test("an article that comes through the proxy has arrived", async () => {
  const arrived = page("https://www-nature-com.ezproxy.example.edu/articles/nature12373", article);
  assert.equal(await judge(proxy, TARGET, arrived), "article");
});

test("the sign-in page of a library needs the user", async () => {
  const form = '<form><input name="user"><input type="password"></form>';
  assert.equal(await judge(proxy, TARGET, page("https://login.ezproxy.example.edu/login?url=x", form)), "sign-in");
  assert.equal(
    await judge(proxy, TARGET, page("https://sso.example.edu/idp/profile/SAML2/Redirect/SSO", form)),
    "sign-in",
  );
  assert.equal(await judge(direct, TARGET, page("https://idp.nature.com/authorize", form)), "sign-in");
});

test("pages that ask for a proof are left to the user", async () => {
  const url = "https://www-nature-com.ezproxy.example.edu/articles/nature12373";
  const script = `<script>${"let x = 1;".repeat(1000)}</script>`;
  assert.equal(
    await judge(proxy, TARGET, page(url, `${script}<p>Verify you are human</p>`, "", "Just a moment...")),
    "sign-in",
  );
  assert.equal(
    await judge(proxy, TARGET, page(url, `<p>Complete the check</p>${script}`, "", "Verifying your browser")),
    "sign-in",
  );
  assert.equal(await judge(proxy, TARGET, page(url, `${article}<p>Verifying your browser</p>`)), "article");
});

test("a library can refuse a website", async () => {
  const refusal = page(
    "https://login.ezproxy.example.edu/login",
    "To allow this, your EZproxy administrator must first authorize the hostname.",
  );
  assert.equal(await judge(proxy, TARGET, refusal), "refused");
});

test("the publisher's page is the article when the user signs in there", async () => {
  assert.equal(await judge(direct, TARGET, page(TARGET, article)), "article");
});

test("the most likely address of a PDF comes first, and other files are left out", () => {
  const { origin } = new URL(TARGET);
  const content = page(
    TARGET,
    `<a href="/articles/nature12373-supplement.pdf">Supplementary information</a>
     <a href="/figures/1">Figure 1</a>
     <a href="/articles/nature12373.pdf">Download PDF</a>
     <a href="/reprints">Reprints and permissions</a>`,
    '<meta name="citation_pdf_url" content="/content/nature12373.pdf">',
  );
  assert.deepEqual(pdfLinks(content), [`${origin}/content/nature12373.pdf`, `${origin}/articles/nature12373.pdf`]);
});

test("a PDF in a frame is found", () => {
  const url = "https://ieeexplore.example.org/stamp/stamp.jsp?arnumber=1";
  const content = page(
    url,
    '<iframe src="https://ieeexplore.example.org/stampPDF/getPDF.jsp?type=pdf&amp;id=1"></iframe><iframe src="/ads"></iframe>',
  );
  assert.deepEqual(pdfLinks(content), ["https://ieeexplore.example.org/stampPDF/getPDF.jsp?type=pdf&id=1"]);
});

test("Claude can only follow links that do no harm", () => {
  const content = page(
    TARGET,
    `<a href="/a">Full  text</a><a href="/a#section">Same page</a><a href="/logout">Log out</a>
     <a href="/cart">Buy article</a><a href="javascript:void(0)">Script</a><a href="/b"></a><a href="http://[">Broken</a>`,
  );
  assert.deepEqual(linksOf(content), [{ text: "Full text", url: "https://www.nature.com/a" }]);
});

test("a page is described without its scripts and long addresses", () => {
  const content = page(TARGET, '<script>secret()</script><h1>Title</h1><p>Text</p><a href="/pdf?session=123">PDF</a>');
  const text = describePage(content, linksOf(content));
  assert.match(
    text,
    /^Page: Page, at www\.nature\.com\n<text>\nTitle ?TextPDF\n<\/text>\n<links>\n1\. PDF \(www\.nature\.com\)\n<\/links>$/,
  );
  assert.ok(!text.includes("secret") && !text.includes("session"));
});

const UNIVERSITIES = [
  { name: "Smith College", country: "United States", url: "https://libproxy.smith.edu/login?url=$@" },
  {
    name: "Massachusetts Institute of Technology",
    country: "United States",
    url: "https://libproxy.mit.edu/login?url=$@",
  },
  { name: "Universität Wien", country: "Austria", url: "https://uaccess.univie.ac.at/login?url=$@" },
  { name: "York University", country: "Canada", url: "https://ezproxy.library.yorku.ca/login?url=$@" },
  { name: "New York University", country: "United States", url: "https://proxy.library.nyu.edu/login?url=$@" },
  { name: "Stanford University", country: "United States", url: "https://stanford.idm.oclc.org/login?url=$@" },
  { name: "Stanford", country: "United States", url: "https://laneproxy.stanford.edu/login?url=$@" },
];

test("universities are found by their name, an abbreviation or a website", () => {
  const names = (name: string) => findByName(UNIVERSITIES, name).map((university) => university.name);
  assert.deepEqual(names("york university"), ["York University", "New York University"]);
  assert.deepEqual(names("MIT"), ["Massachusetts Institute of Technology"]);
  assert.deepEqual(names("universitat wien"), ["Universität Wien"]);
  assert.deepEqual(names("York Canada"), ["York University"]);
  assert.deepEqual(names("Hogwarts"), []);
  assert.deepEqual(names("  "), []);
  const at = (address: string) => findBySite(UNIVERSITIES, address).map((university) => university.name);
  assert.deepEqual(at("https://library.nyu.edu/"), ["New York University"]);
  assert.deepEqual(at("https://library.stanford.edu/"), ["Stanford University", "Stanford"]);
  assert.deepEqual(at("https://smith.idm.oclc.org/"), []);
});
