import assert from "node:assert/strict";
import { test } from "node:test";
import type { Token } from "marked";
import { type MathToken, type PagesToken, tokenize } from "../../src/shared/tokens.ts";

/** All tokens of one type, at any depth. */
function find<T>(markdown: string, type: string): T[] {
  const found: T[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (typeof value !== "object" || value === null) return;
    if ((value as Token).type === type) found.push(value as T);
    Object.values(value).forEach(visit);
  };
  visit([...tokenize(markdown)]);
  return found;
}

const math = (markdown: string) =>
  find<MathToken>(markdown, "math").map(({ tex, display }) => (display ? `$$${tex}$$` : `$${tex}$`));

const pages = (markdown: string) =>
  find<PagesToken>(markdown, "pages").map(({ parts }) => parts.filter(({ page }) => page !== null).map(({ page }) => page));

test("inline and display math", () => {
  assert.deepEqual(math("Let $x_i$ and \\(y\\) be real."), ["$x_i$", "$y$"]);
  assert.deepEqual(math("$$\na = b\n$$"), ["$$a = b$$"]);
  assert.deepEqual(math("Text\n\\[ a = b \\]\nmore"), ["$$a = b$$"]);
  assert.deepEqual(math("\\begin{align*}\na &= b\n\\end{align*}"), ["$$\\begin{align*}\na &= b\n\\end{align*}$$"]);
  assert.deepEqual(math("- item with $a$\n\n| h |\n|---|\n| $b$ |"), ["$a$", "$b$"]);
});

test("prices, code and separate paragraphs are not math", () => {
  assert.deepEqual(math("Between $5 and $10."), []);
  assert.deepEqual(math("It costs \\$5 and $x$ is real."), ["$x$"]);
  assert.deepEqual(math("Use `$HOME` or `$PATH`."), []);
  assert.deepEqual(math("```sh\necho $a $b\n```"), []);
  assert.deepEqual(math("One $a\n\nand b$ two."), []);
  assert.deepEqual(math("\\\\[ x \\\\] and \\\\(y\\\\)"), []);
});

test("underscores and asterisks in math are not emphasis", () => {
  assert.deepEqual(math("Both $a_i * b_i$ and $c_i * d_i$ matter."), ["$a_i * b_i$", "$c_i * d_i$"]);
  assert.equal(find("Both $a_i$ and $b_i$ matter.", "em").length, 0);
  assert.equal(find("*Both* $a_i$ matter.", "em").length, 1);
  assert.deepEqual(math("*Here $x*y$ is a product.*"), ["$x*y$"]);
  assert.equal(find("*Here $x*y$ is a product.*", "em").length, 1);
});

test("math that is still being streamed stays text", () => {
  assert.deepEqual(math("Then $$\\frac{a}{"), []);
  assert.deepEqual(math("Then $x"), []);
});

test("emphasis next to Chinese text without spaces", () => {
  const strong = (markdown: string) => find<{ text: string }>(markdown, "strong").map(({ text }) => text);
  assert.deepEqual(strong("**核心：**内容"), ["核心："]);
  assert.deepEqual(strong("前文**“强调”的**后文"), ["“强调”的"]);
  assert.deepEqual(strong("**第一步 $a*b$。**然后**再**做"), ["第一步 $a*b$。", "再"]);
  assert.deepEqual(strong("使用**$x^2$**表示"), ["$x^2$"]);
  assert.equal(find("他说*“好”*然后", "em").length, 1);
  assert.equal(find("**很*好*的：**内容", "em").length, 1);
  assert.deepEqual(strong("In English: a**(b)**c, 2 ** 3 ** 4"), []);
  assert.equal(find("二 * 三 * 四", "em").length, 0);
});

test("page references", () => {
  assert.deepEqual(pages("See [p. 3]."), [[3]]);
  assert.deepEqual(pages("See [pp. 3-4] and [pp. 7–9]."), [[3], [7]]);
  assert.deepEqual(pages("See [p. 3, 5] and [p. 2; p. 8]."), [[3, 5], [2, 8]]);
  assert.deepEqual(pages("A [p. 3](https://example.com) link and [page 3] are not references."), []);
  const [reference] = find<PagesToken>("[pp. 3-4, 9]", "pages");
  assert.equal(reference!.parts.map(({ text }) => text).join(""), "pp. 3-4, 9");
});

test("HTML is kept as a token, so the page can show it as text", () => {
  assert.equal(find("a <b>bold</b> c", "html").length, 2);
});
