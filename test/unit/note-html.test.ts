import assert from "node:assert/strict";
import { test } from "node:test";
import { DOMParser } from "linkedom";
import { htmlToMarkdown } from "../../src/plugin/notes/html-markdown.ts";
import { escapeHtml, markdownToHtml } from "../../src/plugin/notes/markdown-html.ts";

const pageLink = (page: number) => ({
  url: `zotero://open-pdf/library/items/ABCD2345?page=${page}`,
  label: String(page + 1000),
});
const toHtml = (markdown: string) => markdownToHtml(markdown, { pageLink, topHeading: 3 });
const read = (html: string) => {
  const document = new DOMParser().parseFromString(`<html><body>${html}</body></html>`, "text/html");
  return htmlToMarkdown(document.body.childNodes as unknown as Iterable<Node>);
};
const roundTrip = (markdown: string) => read(toHtml(markdown));

test("Markdown becomes the HTML of Zotero's note editor", () => {
  assert.equal(toHtml("**Bold** and *it*, `a<b`."), "<p><strong>Bold</strong> and <em>it</em>, <code>a&lt;b</code>.</p>");
  assert.equal(toHtml("With $x < y$ here"), '<p>With <span class="math">$x &lt; y$</span> here</p>');
  assert.equal(toHtml("Then $$a = b$$ holds"), '<p>Then</p>\n<pre class="math">$$a = b$$</pre>\n<p>holds</p>');
  assert.equal(toHtml("# One\n\n## Two\n\n### Three"), "<h3>One</h3>\n<h3>Two</h3>\n<h4>Three</h4>");
  assert.equal(
    toHtml("See [pp. 3-4]."),
    '<p>See [<a href="zotero://open-pdf/library/items/ABCD2345?page=3">pp. 1003</a>-' +
      '<a href="zotero://open-pdf/library/items/ABCD2345?page=4">1004</a>].</p>',
  );
});

test("HTML and unsafe links in an answer stay text", () => {
  assert.equal(toHtml('a <img src=x onerror="b"> c'), "<p>a &lt;img src=x onerror=&quot;b&quot;&gt; c</p>");
  assert.equal(toHtml("[x](javascript:alert(1)) [y](file:///etc)"), "<p>x y</p>");
  assert.equal(toHtml("![a](https://example.com/a.png)"), '<p><a href="https://example.com/a.png">a</a></p>');
});

test("a note can show the images that belong to it", () => {
  const image = (name: string) => (name === "image-1" ? '<p><img data-attachment-key="ABCD2345"></p>' : "");
  const write = (markdown: string) => markdownToHtml(markdown, { pageLink, topHeading: 2, image });
  assert.equal(
    write("Look:\n![The bound for $p$](image-1)\nand on"),
    '<p>Look:</p>\n<p><img data-attachment-key="ABCD2345"></p>\n' +
      '<p><em>The bound for <span class="math">$p$</span></em></p>\n<p>and on</p>',
  );
  assert.equal(write("![Lost](image-7)"), "<p>Lost</p>");
});

test("an answer comes back from a note as it was", () => {
  const answers = [
    "The factor shrinks **every** coordinate by *the same* amount [p. 3], see also [pp. 3-4, 9].",
    "## Steps\n\n1. First $x_i^2$\n2. Second:\n   - nested `code`\n   - more\n3. Third\n\nEnd.",
    "$$\n\\hat\\theta = \\left(1 - \\frac{p-2}{\\|X\\|^2}\\right)X\n$$",
    "| Method | Loss |\n| --- | --- |\n| MLE | $p$ |\n| JS | 0.4 \\| 0.5 |",
    "> A quote\n>\n> of two paragraphs",
    "```\nfor i in x:\n    print(i)\n```",
    "**核心：**收缩因子对所有坐标*相同*。\\\n第二行",
    "x<sub>1</sub> ~~old~~ [site](https://example.com/a_b)",
    "---",
  ];
  for (const answer of answers) assert.equal(roundTrip(answer), answer);
});

test("characters that mean something in Markdown stay text", () => {
  const texts = [
    "2 * 3 * 4 costs $5 or $6",
    "# no heading",
    "1. no list",
    "- no list",
    "> no quote",
    "a_b _c_ ~~d~~ ~5",
    "`x` <b>y</b>",
    "\\[ x \\] \\(y\\) a\\b",
  ];
  for (const text of texts) {
    const html = `<p>${escapeHtml(text)}</p>`;
    assert.equal(toHtml(read(html)), html);
  }
});

test("a note that was saved by the note editor", () => {
  const html =
    "<ul><li>\none\n</li><li>\n<p>two</p>\n<p>more</p>\n</li></ul>" +
    '<p><span style="text-decoration: line-through">old</span> <strong>bold </strong>text</p>' +
    "<p><u>under</u>&nbsp;line</p>";
  assert.equal(read(html), "- one\n- two\n\n  more\n\n~~old~~ **bold** text\n\nunder line");
});
