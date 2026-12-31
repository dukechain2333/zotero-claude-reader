// Turns Claude's Markdown into HTML in the form that Zotero's note editor
// writes itself. Pure functions, covered by unit tests.

import type { Token, Tokens } from "marked";
import { isSafeLink } from "../../shared/links.ts";
import { type MathToken, type PagesToken, tokenize } from "../../shared/tokens.ts";

/** Finds the link for a page of the paper, and the number that is printed on it. */
export type PageLink = (page: number) => { url: string; label: string } | null;

export interface HtmlOptions {
  pageLink: PageLink;
  /** Level of the largest heading, from 1 to 6. */
  topHeading: number;
  /** Finds an image that is not from the web. Returns "" if there is none. */
  image?(address: string): string;
}

export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

/** A link. The caller checks that the address is safe to open. */
export function link(url: string, html: string): string {
  return `<a href="${escapeHtml(url)}">${html}</a>`;
}

/** A whole note, with its title. */
export function newNote(title: string, body = ""): string {
  return `<div data-schema-version="9"><h1>${escapeHtml(title)}</h1>\n${body}${body && "\n"}</div>`;
}

export function markdownToHtml(markdown: string, options: HtmlOptions): string {
  return new Writer(options).blocks(tokenize(markdown));
}

class Writer {
  private options: HtmlOptions;

  constructor(options: HtmlOptions) {
    this.options = options;
  }

  blocks(tokens: Token[]): string {
    return tokens
      .map((token) => this.block(token))
      .filter(Boolean)
      .join("\n");
  }

  private block(token: Token): string {
    switch (token.type) {
      case "space":
      case "def":
        return "";
      case "paragraph":
        return this.paragraph(token.tokens ?? []);
      case "text":
        return this.paragraph(token.tokens ?? [token]);
      case "heading": {
        // Markdown's second level is the usual one for the parts of an answer.
        const { topHeading } = this.options;
        const level = Math.min(6, Math.max(topHeading, (token as Tokens.Heading).depth + topHeading - 2));
        return `<h${level}>${this.inline(token.tokens)}</h${level}>`;
      }
      case "code":
        return `<pre>${escapeHtml(token.text)}</pre>`;
      case "blockquote":
        return `<blockquote>\n${this.blocks(token.tokens ?? [])}\n</blockquote>`;
      case "list":
        return this.list(token as Tokens.List);
      case "table":
        return this.table(token as Tokens.Table);
      case "hr":
        return "<hr>";
      case "math":
        return displayMath((token as MathToken).tex);
      default:
        return `<p>${escapeHtml(token.raw.trim())}</p>`;
    }
  }

  /** In a note, displayed formulas and images stand between paragraphs. */
  private paragraph(tokens: Token[]): string {
    const parts: string[] = [];
    let rest: Token[] = [];
    const flush = () => {
      const html = this.inline(rest).trim();
      if (html) parts.push(`<p>${html}</p>`);
      rest = [];
    };
    for (const token of tokens) {
      const image = token.type === "image" && this.options.image?.(token.href);
      if (token.type === "math" && (token as MathToken).display) {
        flush();
        parts.push(displayMath((token as MathToken).tex));
      } else if (image) {
        flush();
        parts.push(image);
        if (token.tokens?.length) parts.push(`<p><em>${this.inline(token.tokens)}</em></p>`);
      } else {
        rest.push(token);
      }
    }
    flush();
    return parts.join("\n");
  }

  private list({ ordered, start, items }: Tokens.List): string {
    const rows = items.map((item) => {
      const box = item.task ? (item.checked ? "☑ " : "☐ ") : "";
      const content = this.blocks(item.tokens.filter((token) => token.type !== "checkbox"));
      return `<li>\n${box ? content.replace(/^(<p>)?/, `$&${box}`) : content}\n</li>`;
    });
    const tag = ordered ? "ol" : "ul";
    const from = ordered && start && start !== 1 ? ` start="${start}"` : "";
    return `<${tag}${from}>\n${rows.join("\n")}\n</${tag}>`;
  }

  private table({ header, rows }: Tokens.Table): string {
    const row = (cells: Tokens.TableCell[], tag: string) =>
      `<tr>\n${cells.map((cell) => `<${tag}>\n<p>${this.inline(cell.tokens)}</p>\n</${tag}>`).join("\n")}\n</tr>`;
    const lines = [row(header, "th"), ...rows.map((cells) => row(cells, "td"))];
    return `<table>\n<tbody>\n${lines.join("\n")}\n</tbody>\n</table>`;
  }

  private inline(tokens: Token[] | undefined): string {
    let html = "";
    const queue = [...(tokens ?? [])];
    for (let token = queue.shift(); token; token = queue.shift()) {
      // The only HTML that Markdown has no other way to write.
      const tag = token.type === "html" ? /^<(sub|sup)>$/i.exec(token.raw)?.[1]?.toLowerCase() : undefined;
      const end = tag ? queue.findIndex(({ raw }) => raw.toLowerCase() === `</${tag}>`) : -1;
      html += end >= 0 ? `<${tag}>${this.inline(queue.splice(0, end + 1).slice(0, -1))}</${tag}>` : this.span(token);
    }
    return html;
  }

  private span(token: Token): string {
    switch (token.type) {
      case "text":
        return token.tokens ? this.inline(token.tokens) : escapeHtml(token.text);
      case "escape":
        return escapeHtml(token.text);
      case "strong":
        return `<strong>${this.inline(token.tokens)}</strong>`;
      case "em":
        return `<em>${this.inline(token.tokens)}</em>`;
      case "del":
        return `<span style="text-decoration: line-through">${this.inline(token.tokens)}</span>`;
      case "codespan":
        return `<code>${escapeHtml(token.text)}</code>`;
      case "br":
        return "<br>";
      case "html":
        return /^<br\s*\/?>$/i.test(token.raw) ? "<br>" : escapeHtml(token.raw);
      case "link":
        return isSafeLink(token.href) ? link(token.href, this.inline(token.tokens)) : this.inline(token.tokens);
      case "image": {
        const text = escapeHtml(token.text || token.href);
        return /^https?:\/\//i.test(token.href) ? link(token.href, text) : text;
      }
      case "math":
        return `<span class="math">$${escapeHtml((token as MathToken).tex)}$</span>`;
      case "pages":
        return this.pages(token as PagesToken);
      default:
        return escapeHtml(token.raw);
    }
  }

  private pages({ parts }: PagesToken): string {
    const text = parts.map((part) => part.text).join("");
    // One link for each number, so that a range can be read back.
    const links = text.replace(/((?:pp?\.\s*)?)(\d+)/g, (whole, prefix: string, number: string) => {
      const target = this.options.pageLink(Number(number));
      return target ? link(target.url, escapeHtml(prefix + target.label)) : whole;
    });
    return `[${links}]`;
  }
}

function displayMath(tex: string): string {
  return `<pre class="math">$$${escapeHtml(tex)}$$</pre>`;
}
