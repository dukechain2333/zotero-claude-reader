// Brings what several services have found together in one list. Pure functions,
// covered by unit tests.

import type { PaperCard } from "../../shared/types.ts";
import { normalizeTitle } from "./identifiers.ts";
import { type FoundPaper, sortIds } from "./sources.ts";

/** Keeps the first result of a service from counting much more than its second one. */
const RANK_OFFSET = 10;
/** Shorter titles, such as "Introduction", can belong to different papers. */
const MIN_TITLE_LENGTH = 16;
/** A preprint and its published version can be a few years apart. */
const MAX_YEARS_APART = 3;
const ABSTRACT_LENGTH = 400;

/**
 * One list from the lists of several services. A paper that several of them
 * have found, or that one of them has at the top, comes first. The lists have
 * to be in the order in which their details are to be trusted.
 */
export function mergeResults(lists: FoundPaper[][], query = ""): FoundPaper[] {
  const wanted = normalizeTitle(query);
  const groups: { papers: FoundPaper[]; score: number }[] = [];
  for (const list of lists) {
    for (const [index, paper] of list.entries()) {
      const matching = groups.filter(({ papers }) => papers.some((other) => isSame(paper, other)));
      const group = matching[0] ?? { papers: [], score: 0 };
      if (!matching.length) groups.push(group);
      // A paper can be the link between two entries that seemed to be different.
      for (const other of matching.slice(1)) {
        group.papers.push(...other.papers);
        group.score += other.score;
        groups.splice(groups.indexOf(other), 1);
      }
      group.papers.push(paper);
      group.score += 1 / (RANK_OFFSET + index);
    }
  }
  return groups
    .map(({ papers, score }) => ({ paper: combine(papers), score }))
    .map(({ paper, score }) => ({ paper, score: wanted && normalizeTitle(paper.title) === wanted ? score + 1 : score }))
    .sort((a, b) => b.score - a.score)
    .map(({ paper }) => paper);
}

export function isSame(a: FoundPaper, b: FoundPaper): boolean {
  if (a.ids.some((id) => b.ids.includes(id))) return true;
  const title = normalizeTitle(a.title);
  if (title.length < MIN_TITLE_LENGTH || title !== normalizeTitle(b.title)) return false;
  return !a.year || !b.year || Math.abs(a.year - b.year) <= MAX_YEARS_APART;
}

const isPreprint = ({ venue }: FoundPaper) =>
  /^(?:arxiv|biorxiv|medrxiv|ssrn|research square|preprints)/i.test(venue ?? "");

function combine(papers: FoundPaper[]): FoundPaper {
  // The published version says where and when the paper has appeared.
  const ordered = [...papers.filter((paper) => !isPreprint(paper)), ...papers.filter(isPreprint)];
  const merged: FoundPaper = Object.assign({}, ...ordered.toReversed());
  const citations = ordered.flatMap((paper) => paper.citations ?? []);
  if (citations.length) merged.citations = Math.max(...citations);
  merged.authors = ordered.find(({ authors }) => authors.length)?.authors ?? [];
  merged.ids = sortIds(ordered.flatMap(({ ids }) => ids));
  merged.id = merged.ids[0]!;
  return merged;
}

const lastName = (name: string) => (name.includes(",") ? name.split(",")[0]! : (name.split(" ").at(-1) ?? name)).trim();

/** "Vaswani, Shazeer, Parmar et al." */
export function shortAuthors(authors: string[]): string {
  const names = authors.map(lastName);
  return names.length > 4 ? `${names.slice(0, 3).join(", ")} et al.` : names.join(", ");
}

/** What a card shows of a paper. */
export function toCard({ id, title, authors, year, venue, citations, pdf }: FoundPaper, remark?: string): PaperCard {
  return {
    id,
    title,
    details: [shortAuthors(authors), year, venue].filter(Boolean).join(" · "),
    ...(citations === undefined ? {} : { citations }),
    ...(pdf ? { isOpen: true } : {}),
    ...(remark ? { remark } : {}),
  };
}

/** A paper as Claude gets to know it. `status` says for example that it is in the library. */
export function describePaper(
  { id, title, authors, year, venue, citations, pdf, abstract }: FoundPaper,
  status?: string,
): string {
  const details = [
    shortAuthors(authors),
    year,
    venue,
    citations === undefined ? "" : `cited ${citations} times`,
    pdf ? "free PDF" : "",
    status,
  ];
  const lines = [`[${id}] ${title}`, details.filter(Boolean).join(" · ")];
  if (abstract)
    lines.push(abstract.length > ABSTRACT_LENGTH ? `${abstract.slice(0, ABSTRACT_LENGTH).trimEnd()}…` : abstract);
  return lines.filter(Boolean).join("\n  ");
}
