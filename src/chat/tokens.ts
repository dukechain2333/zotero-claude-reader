// Splits Claude's Markdown into tokens. On top of GitHub-flavored Markdown it
// understands LaTeX math and page references such as [p. 3] or [pp. 3-4].

import { Marked, type Token } from "marked";

export interface MathToken {
  type: "math";
  raw: string;
  tex: string;
  display: boolean;
}

export interface PagesToken {
  type: "pages";
  raw: string;
  /** Text between the links, with the page number that each link opens. */
  parts: { text: string; page: number | null }[];
}

const INLINE_MATH = [
  { pattern: /^\$\$([^$]+?)\$\$/, display: true },
  // As in Pandoc: no space inside the dollar signs and no digit after them, so
  // that "between $5 and $10" stays text.
  { pattern: /^\$(?!\s)((?:\\[\s\S]|[^\\$])+?)(?<!\s)\$(?!\d)/, display: false },
  { pattern: /^\\\(([\s\S]+?)\\\)/, display: false },
  { pattern: /^\\\[([\s\S]+?)\\\]/, display: true },
];

const BLOCK_MATH = [
  /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/,
  /^ {0,3}\\\[([\s\S]+?)\\\][ \t]*(?:\n+|$)/,
  /^ {0,3}(\\begin\{([a-z]+\*?)\}[\s\S]+?\\end\{\2\})[ \t]*(?:\n+|$)/,
];

const PAGE = String.raw`\d+(?:\s*[-–]\s*\d+)?`;
const PAGES = new RegExp(String.raw`^\[(pp?\.\s*${PAGE}(?:\s*(?:,|;|and)\s*(?:pp?\.\s*)?${PAGE})*)\](?!\()`);

const marked = new Marked({
  gfm: true,
  extensions: [
    {
      name: "blockMath",
      level: "block",
      start: (source) => /(?:^|\n) {0,3}(?:\$\$|\\\[|\\begin\{)/.exec(source)?.index,
      tokenizer(source): MathToken | undefined {
        for (const pattern of BLOCK_MATH) {
          const match = pattern.exec(source);
          if (match) return { type: "math", raw: match[0], tex: match[1]!.trim(), display: true };
        }
        return undefined;
      },
    },
    {
      name: "inlineMath",
      level: "inline",
      start: (source) => /\$|\\\(|\\\[/.exec(source)?.index,
      tokenizer(source): MathToken | undefined {
        for (const { pattern, display } of INLINE_MATH) {
          const match = pattern.exec(source);
          if (match) return { type: "math", raw: match[0], tex: match[1]!.trim(), display };
        }
        return undefined;
      },
    },
    {
      name: "pages",
      level: "inline",
      start: (source) => /\[pp?\./.exec(source)?.index,
      tokenizer(source): PagesToken | undefined {
        const match = PAGES.exec(source);
        return match ? { type: "pages", raw: match[0], parts: splitPages(match[1]!) } : undefined;
      },
    },
  ],
  hooks: {
    // An asterisk or underscore in a formula does not start or end emphasis.
    emStrongMask: (source) =>
      source.replace(/\$[^$\n]+\$|\\\([\s\S]+?\\\)/g, (math) => "a".repeat(math.length)),
  },
});

function splitPages(text: string): PagesToken["parts"] {
  return text
    .split(new RegExp(String.raw`((?:pp?\.\s*)?${PAGE})`))
    .filter(Boolean)
    .map((part) => {
      const page = /\d+/.exec(part);
      return { text: part, page: page ? Number(page[0]) : null };
    });
}

export function tokenize(markdown: string): Token[] {
  return marked.lexer(markdown);
}
