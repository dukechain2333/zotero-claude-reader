// Turns the HTML of a Zotero note back into Markdown, for conversations that
// come from another device. Covered by unit tests.

const BLOCKS = new Set([
  "BLOCKQUOTE", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "HR", "LI", "OL", "P", "PRE", "TABLE", "UL",
]);

interface Block {
  text: string;
  isList?: boolean;
}

/** Reads the page number from a link that opens a page of the paper. */
const PAGE_LINK = /^zotero:\/\/open(?:-pdf)?\/.*[?&]page=(\d+)/;

export function htmlToMarkdown(nodes: Iterable<Node>): string {
  return joinBlocks(toBlocks(nodes));
}

function joinBlocks(blocks: Block[]): string {
  return blocks.map(({ text }) => text).join("\n\n");
}

export function isBlock(node: Node): boolean {
  return BLOCKS.has(node.nodeName);
}

function toBlocks(nodes: Iterable<Node>): Block[] {
  const blocks: Block[] = [];
  let line: Node[] = [];
  const flush = () => {
    const text = protectLines(inline(line).trim());
    if (text) blocks.push({ text });
    line = [];
  };
  for (const node of nodes) {
    if (!isBlock(node)) {
      line.push(node);
      continue;
    }
    flush();
    blocks.push(...toBlock(node as Element));
  }
  flush();
  return blocks;
}

function toBlock(element: Element): Block[] {
  const { nodeName, childNodes } = element;
  switch (nodeName) {
    case "HR":
      return [{ text: "---" }];
    case "PRE":
      return [{ text: element.classList.contains("math") ? displayMath(element) : codeBlock(element) }];
    case "BLOCKQUOTE":
      return [{ text: prefixLines(joinBlocks(toBlocks(childNodes)), "> ") }];
    case "UL":
    case "OL":
      return [{ text: list(element), isList: true }];
    case "TABLE":
      return [{ text: table(element) }];
    case "P":
    case "DIV":
    case "LI":
      return toBlocks(childNodes);
    default: {
      const text = inline(childNodes).replace(/\s+/g, " ").trim();
      // The largest heading of an answer in a note is the third level.
      return text ? [{ text: `${"#".repeat(Math.max(1, Number(nodeName[1]) - 1))} ${text}` }] : [];
    }
  }
}

function list(element: Element): string {
  let number = Number(element.getAttribute("start") ?? 1);
  return [...element.children]
    .map((item) => {
      const marker = element.nodeName === "OL" ? `${number++}. ` : "- ";
      const [first, ...rest] = toBlocks(item.childNodes);
      let text = first?.text ?? "";
      for (const block of rest) text += `${block.isList ? "\n" : "\n\n"}${block.text}`;
      return marker + text.replace(/\n(?=[^\n])/g, `\n${" ".repeat(marker.length)}`);
    })
    .join("\n");
}

function table(element: Element): string {
  const rows = [...element.querySelectorAll("tr")].map((row) =>
    [...row.children].map((cell) =>
      toBlocks(cell.childNodes)
        .map(({ text }) => text)
        .join("<br>")
        .replace(/\n/g, " ")
        .replaceAll("|", "\\|"),
    ),
  );
  const [header, ...body] = rows;
  if (!header) return "";
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [line(header), line(header.map(() => "---")), ...body.map(line)].join("\n");
}

function displayMath(element: Element): string {
  return `$$\n${withoutDollars(element)}\n$$`;
}

function withoutDollars(element: Element): string {
  return (element.textContent ?? "").trim().replace(/^\$+|\$+$/g, "").trim();
}

function codeBlock(element: Element): string {
  const code = (element.textContent ?? "").replace(/^\n|\n$/g, "");
  const fence = fenceFor(code, 3);
  return `${fence}\n${code}\n${fence}`;
}

/** Backticks that do not occur in the code. */
function fenceFor(code: string, minimum: number): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map(([run]) => run.length));
  return "`".repeat(Math.max(minimum, longest + 1));
}

function prefixLines(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line) => (prefix + line).trimEnd())
    .join("\n");
}

function inline(nodes: Iterable<Node>): string {
  let text = "";
  for (const node of nodes) text += span(node);
  return text;
}

function span(node: Node): string {
  if (node.nodeType === 3) return escapeText((node.nodeValue ?? "").replace(/\s+/g, " "));
  if (node.nodeType !== 1) return "";
  const element = node as HTMLElement;
  const content = () => inline(element.childNodes);
  switch (element.nodeName) {
    case "BR":
      return "\\\n";
    case "STRONG":
    case "B":
      return wrap("**", content());
    case "EM":
    case "I":
      return wrap("*", content());
    case "S":
    case "DEL":
    case "STRIKE":
      return wrap("~~", content());
    case "SUB":
    case "SUP": {
      const tag = element.nodeName.toLowerCase();
      return `<${tag}>${content()}</${tag}>`;
    }
    case "CODE": {
      const code = element.textContent ?? "";
      const fence = fenceFor(code, 1);
      const space = /^`|`$/.test(code) ? " " : "";
      return code && `${fence}${space}${code}${space}${fence}`;
    }
    case "A":
      return toLink(element, content);
    case "SPAN":
      if (element.classList.contains("math")) return `$${withoutDollars(element)}$`;
      return /line-through/.test(element.getAttribute("style") ?? "") ? wrap("~~", content()) : content();
    default:
      return content();
  }
}

function toLink(element: Element, content: () => string): string {
  const url = element.getAttribute("href") ?? "";
  const page = PAGE_LINK.exec(url)?.[1];
  // The note shows the number that is printed on the page.
  if (page) return (/^pp?\.\s*/.exec(element.textContent ?? "")?.[0] ?? "") + page;
  if (!/^https?:\/\//i.test(url)) return content();
  return `[${content()}](${/[\s()]/.test(url) ? `<${url}>` : url})`;
}

/** Markdown does not allow spaces next to the inner side of a marker. */
function wrap(marker: string, content: string): string {
  const [, before, text, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(content)!;
  return text ? before + marker + text + marker + after : content;
}

/** Escapes what Markdown would read as markup. Brackets stay, because \[ and \( start a formula. */
function escapeText(text: string): string {
  return text
    .replace(/[\\`*$]|~(?=~)|(?<=~)~|<(?=[a-z/!?])/gi, "\\$&")
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_");
}

/** Escapes what would turn a line of text into a heading, a quote or a list. */
function protectLines(text: string): string {
  return text
    .replace(/^(?=>|(?:#{1,6}|[+-])(?:\s|$)|---|===)/gm, "\\")
    .replace(/^(\d{1,9})(?=[.)](?:\s|$))/gm, "$1\\");
}
