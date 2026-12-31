// Picks parts out of the text of a document. Pure functions, covered by unit tests.

import { type DocumentText, markPages } from "../conversations/prompt.ts";
import { fold } from "./facts.ts";

/** Characters to show on each side of a word that was found. */
const AROUND = 300;

/** Reads "1-3, 8". The numbers in the result count from 0. */
export function parsePages(text: string): number[] {
  const pages = new Set<number>();
  for (const [, from, to] of text.matchAll(/(\d+)(?:\s*[-–—]\s*(\d+))?/g)) {
    const first = Number(from);
    const last = Math.min(Number(to ?? from), first + 1000);
    for (let page = first; page <= last; page++) if (page > 0) pages.add(page - 1);
  }
  return [...pages].sort((a, b) => a - b);
}

/** The whole text, or some of its pages, up to a limit. */
export function describePages(document: DocumentText, wanted: number[] | null, limit: number): string {
  const { pages } = document;
  if (!pages || !wanted) {
    const whole = markPages(document);
    if (whole.length <= limit) return whole;
    const shown = whole.slice(0, limit);
    const last = [...shown.matchAll(/\[\[page (\d+)\]\]/g)].at(-1)?.[1];
    return `${shown}\n\n(The text goes on${last && pages ? ` after page ${last}, up to page ${pages.length}. Use \`pages\` to read on` : ""}.)`;
  }
  const existing = wanted.filter((index) => index < pages.length);
  if (!existing.length) throw new Error(`This file has ${pages.length} pages.`);
  const parts: string[] = [];
  let length = 0;
  for (const index of existing) {
    const part = `[[page ${index + 1}]]\n${pages[index]!.trim()}`;
    length += part.length;
    if (length > limit) return `${parts.join("\n\n")}\n\n(Too long. Read on from page ${index + 1}.)`;
    parts.push(part);
  }
  return parts.join("\n\n");
}

/** The passages that contain all of the words close together, or the ones with most of them. */
export function findPassages(document: DocumentText, query: string, limit: number): string {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const texts = document.pages ?? [document.text];
  const passages: { index: number; score: number; text: string }[] = [];
  for (const [index, page] of texts.entries()) {
    const clean = page.replace(/\s+/g, " ");
    // The positions in the folded text are only right if folding keeps the length.
    const folded = [...clean].map((character) => fold(character).charAt(0) || " ").join("");
    let from = 0;
    while (from < folded.length) {
      const at = Math.min(...words.map((word) => folded.indexOf(word, from)).filter((position) => position >= 0));
      if (!Number.isFinite(at)) break;
      const start = Math.max(0, at - AROUND);
      const end = at + AROUND;
      const part = folded.slice(start, end);
      const score = words.filter((word) => part.includes(word)).length;
      passages.push({ index, score, text: `…${[...clean].slice(start, end).join("").trim()}…` });
      from = end;
    }
  }
  if (!passages.length) return `Nothing in the text contains “${query}”. It may use another word.`;
  const lines: string[] = [];
  let length = 0;
  for (const { index, text } of passages.sort((a, b) => b.score - a.score || a.index - b.index)) {
    const line = document.pages ? `[[page ${index + 1}]] ${text}` : text;
    length += line.length;
    if (length > limit) {
      lines.push(`(${passages.length - lines.length} more passages)`);
      break;
    }
    lines.push(line);
  }
  return lines.join("\n\n");
}
