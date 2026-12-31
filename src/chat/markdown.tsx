// Draws Markdown as elements. Claude's answers can repeat text from a paper or a
// website, and this page runs with Zotero's privileges, so answers never become
// HTML: every token turns into an element created here, or into plain text.

import katex from "katex";
import type { Token, Tokens } from "marked";
import type { ComponentChildren, VNode } from "preact";
import { memo } from "preact/compat";
import { useContext, useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { HostContext } from "./host-context.ts";
import { isSafeLink } from "../shared/links.ts";
import { type MathToken, type PagesToken, tokenize } from "../shared/tokens.ts";

export function Markdown({ text }: { text: string }) {
  const tokens = useMemo(() => tokenize(text), [text]);
  return (
    <div class="markdown">
      {tokens.map((token, index) => (
        <TopLevelBlock key={index} token={token} />
      ))}
    </div>
  );
}

/** While an answer streams in, only the blocks that changed are drawn again. */
const TopLevelBlock = memo(
  ({ token }: { token: Token }) => <>{block(token)}</>,
  (before, after) => before.token.raw === after.token.raw,
);

const blocks = (tokens: Token[]) => tokens.map((token, index) => <TopLevelBlock key={index} token={token} />);

function block(token: Token): ComponentChildren {
  switch (token.type) {
    case "space":
    case "def":
      return null;
    case "paragraph":
      return <p>{inline(token.tokens)}</p>;
    case "text":
      return inline(token.tokens ?? [token]);
    case "heading": {
      // The page itself has headings above the answers.
      const Heading = `h${Math.min(6, (token as Tokens.Heading).depth + 2)}` as "h3";
      return <Heading>{inline(token.tokens)}</Heading>;
    }
    case "code":
      return (
        <pre>
          <code>{token.text}</code>
        </pre>
      );
    case "blockquote":
      return <blockquote>{blocks(token.tokens ?? [])}</blockquote>;
    case "list":
      return list(token as Tokens.List);
    case "table":
      return table(token as Tokens.Table);
    case "hr":
      return <hr />;
    case "math":
      return <Formula token={token as MathToken} />;
    default:
      return <p>{token.raw}</p>;
  }
}

function list({ ordered, start, items }: Tokens.List): VNode {
  const children = items.map((item, index) => (
    <li key={index} class={item.task ? "task" : undefined}>
      {item.task && <span class="checkbox">{item.checked ? "☑" : "☐"}</span>}
      {blocks(item.tokens.filter((token) => token.type !== "checkbox"))}
    </li>
  ));
  return ordered ? <ol start={start || 1}>{children}</ol> : <ul>{children}</ul>;
}

function table({ header, rows }: Tokens.Table): VNode {
  const align = (cell: Tokens.TableCell) => (cell.align ? { textAlign: cell.align } : undefined);
  return (
    <div class="table">
      <table>
        <thead>
          <tr>
            {header.map((cell, index) => (
              <th key={index} style={align(cell)}>
                {inline(cell.tokens)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, index) => (
                <td key={index} style={align(cell)}>
                  {inline(cell.tokens)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function inline(tokens: Token[] | undefined): ComponentChildren[] {
  const result: ComponentChildren[] = [];
  const queue = [...(tokens ?? [])];
  for (let token = queue.shift(); token; token = queue.shift()) {
    // The only HTML that Markdown has no other way to write.
    const tag = token.type === "html" ? /^<(sub|sup)>$/i.exec(token.raw)?.[1]?.toLowerCase() : undefined;
    const end = tag ? queue.findIndex(({ raw }) => raw.toLowerCase() === `</${tag}>`) : -1;
    if (end >= 0) {
      const Tag = tag as "sub" | "sup";
      result.push(<Tag>{inline(queue.splice(0, end + 1).slice(0, -1))}</Tag>);
    } else {
      result.push(inlineToken(token));
    }
  }
  return result;
}

function inlineToken(token: Token): ComponentChildren {
  switch (token.type) {
    case "text":
      return token.tokens ? inline(token.tokens) : token.text;
    case "escape":
      return token.text;
    case "strong":
      return <strong>{inline(token.tokens)}</strong>;
    case "em":
      return <em>{inline(token.tokens)}</em>;
    case "del":
      return <del>{inline(token.tokens)}</del>;
    case "codespan":
      return <code>{token.text}</code>;
    case "br":
      return <br />;
    case "html":
      return /^<br\s*\/?>$/i.test(token.raw) ? <br /> : token.raw;
    case "link":
      return <Link url={token.href}>{inline(token.tokens)}</Link>;
    case "image":
      // Loading it would tell a server that the user reads this answer.
      return <Link url={token.href}>{token.text || token.href}</Link>;
    case "math":
      return <Formula token={token as MathToken} />;
    case "pages":
      return <Pages token={token as PagesToken} />;
    default:
      return token.raw;
  }
}

function Link({ url, children }: { url: string; children: ComponentChildren }) {
  const { actions } = useContext(HostContext);
  if (!isSafeLink(url)) return <>{children}</>;
  const open = () => actions.openLink(url);
  // Without an address, so that nothing can open it inside this page. A button would not wrap like text.
  const onKeyDown = ({ key }: KeyboardEvent) => key === "Enter" && open();
  return (
    <a role="link" tabIndex={0} class="link" title={url} onClick={open} onKeyDown={onKeyDown}>
      {children}
    </a>
  );
}

function Pages({ token }: { token: PagesToken }) {
  const { actions, attachmentKey, pageLabels } = useContext(HostContext);
  return (
    <span class="pages">
      {token.parts.map(({ text, page }, index) => {
        // In the chat about the library, no file is open.
        if (page === null || !attachmentKey) return text;
        const label = pageLabels[page - 1];
        return (
          <button
            key={index}
            type="button"
            class="page-link"
            title={label ? `Go to page ${label} (${page} in the file)` : `Go to page ${page}`}
            onClick={() => actions.goToPage(page - 1, attachmentKey)}
          >
            {/* Show the numbers that are printed on the pages, as Zotero does. */}
            {text.replace(/\d+/g, (number) => pageLabels[Number(number) - 1] ?? number)}
          </button>
        );
      })}
    </span>
  );
}

function Formula({ token }: { token: MathToken }) {
  const element = useRef<HTMLSpanElement>(null);
  const { tex, display, raw } = token;
  useLayoutEffect(() => {
    katex.render(tex, element.current!, {
      displayMode: display,
      throwOnError: false,
      errorColor: "#db2c3a",
      strict: "ignore",
      trust: false,
    });
  }, [tex, display]);
  return <span ref={element} class={display ? "math display" : "math"} data-source={raw.trim()} />;
}

/** Copies formulas as LaTeX. By default the browser copies every symbol twice. */
export function handleCopy(event: ClipboardEvent): void {
  const selection = getSelection();
  if (!selection || selection.isCollapsed || !event.clipboardData) return;
  const range = selection.getRangeAt(0).cloneRange();
  const formulaAt = (node: Node) =>
    (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>(".math");
  const first = formulaAt(range.startContainer);
  const last = formulaAt(range.endContainer);
  if (first) range.setStartBefore(first);
  if (last) range.setEndAfter(last);

  const copy = document.createElement("div");
  copy.className = "copy-area";
  copy.append(range.cloneContents());
  const formulas = copy.querySelectorAll<HTMLElement>(".math");
  if (!formulas.length) return;
  for (const formula of formulas) formula.replaceWith(formula.dataset["source"] ?? "");
  // Only an element on the page has line breaks in its innerText.
  document.body.append(copy);
  event.clipboardData.setData("text/plain", copy.innerText);
  copy.remove();
  event.preventDefault();
}
