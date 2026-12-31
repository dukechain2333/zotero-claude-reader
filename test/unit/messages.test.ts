import assert from "node:assert/strict";
import { test } from "node:test";
import type { Token } from "marked";
import { answerParts, hasGivenAddress } from "../../src/shared/messages.ts";
import { tokenize } from "../../src/shared/tokens.ts";
import type { Message, PaperCard } from "../../src/shared/types.ts";

const asMarkdown = (card: PaperCard): string => {
  const [text] = answerParts({
    id: "a",
    role: "assistant",
    blocks: [{ type: "tool", id: "1", name: "show_papers", detail: "", state: "done", papers: [card] }],
    state: "done",
    createdAt: 0,
  });
  return text as string;
};

/** The text without Markdown. Anything but text and links shows up with its type. */
const plain = (tokens: Token[]): string =>
  tokens
    .map((token): string => {
      if (token.type === "list")
        return token["items"].map(({ tokens: inner }: { tokens: Token[] }) => plain(inner)).join("");
      if ("tokens" in token && token.tokens && (token.type === "text" || token.type === "link"))
        return plain(token.tokens);
      return token.type === "text" || token.type === "escape" ? token["text"] : `{${token.type}}`;
    })
    .join("");

test("cards of papers say the same as Markdown", () => {
  const texts = [
    "The source ([KMH+20]), see also [HNA+17]",
    "From $5 to $10 for *all* of_the_code, `x` <b>",
    "One [open, one] closed] and [nested [brackets]]",
    "a \\ b",
  ];
  for (const text of texts) {
    const markdown = asMarkdown({ id: "doi:10.1000/182", title: text, details: "Kaplan · 2020", remark: text });
    assert.equal(plain(tokenize(markdown)), `${text} — Kaplan · 2020 — ${text}`);
  }
});

test("only the user can give an address", () => {
  const source = { page: 1 } as never;
  const messages: Message[] = [
    {
      id: "a",
      role: "user",
      text: "Add example.org/a?id=1, please.",
      attachments: [{ id: "b", kind: "text", text: "See https://example.net/data.", source }],
      createdAt: 0,
    },
    {
      id: "c",
      role: "assistant",
      blocks: [{ type: "text", text: "There is also https://example.com/b." }],
      state: "done",
      createdAt: 0,
    },
  ];
  for (const [address, expected] of [
    ["https://example.org/a?id=1", true],
    ["https://example.org/a", true],
    ["https://example.net/data", true],
    ["https://example.org/a?id=1&notes=secret", false],
    ["https://example.net/data?notes=secret", false],
    ["https://example.com/b", false],
  ] as const) {
    assert.equal(hasGivenAddress(messages, address), expected, address);
  }
});
