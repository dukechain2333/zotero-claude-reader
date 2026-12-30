// The note that carries a conversation to the user's other devices: what it
// looks like, and how to read it again. Covered by unit tests.
//
// A note is a page to read and to edit, so it has no hidden copy of the
// conversation. What a reader does not need to see is in places that Zotero's
// note editor keeps: the link above each answer names the question, and quotes
// and images say where in the paper they come from, as Zotero's own quotes do.

import { modelName } from "../../shared/format.ts";
import { answerParts, answerText, type Exchange } from "../../shared/messages.ts";
import { toolId } from "../../shared/tool-names.ts";
import type {
  AssistantMessage,
  Attachment,
  Block,
  ImageAttachment,
  SavedItem,
  SourceLocation,
  TextAttachment,
  UserMessage,
} from "../../shared/types.ts";
import { DEFAULT_QUESTION, shorten } from "../conversations/prompt.ts";
import { htmlToMarkdown } from "./html-markdown.ts";
import { escapeHtml, link, markdownToHtml, newNote } from "./markdown-html.ts";

/** Clicking on such a link opens the conversation in the plugin. */
export const LINK_PREFIX = "zotero://claude-reader/";

/** Tag of the notes with conversations. */
export const CONVERSATION_TAG = "Claude conversation";

const TITLE_PREFIX = "Claude: ";
const HEADING_LIMIT = 120;
const QUOTE_COLOR = "#d97757";
/** Captures are rendered for Claude at about this many pixels for each one in the note. */
const IMAGE_SCALE = 2.5;
const MAX_IMAGE_WIDTH = 520;

export type AnsweredExchange = Required<Exchange>;

/** Addresses in the user's library. */
export interface LibraryLinks {
  /** Address of a file, which is the same on all of the user's devices. */
  fileURI(attachmentKey: string): string;
  /** Link to a page of a file, or null if the file has no pages. */
  pageLink(attachmentKey: string | undefined, page: number): { url: string; label: string } | null;
  /** Link that shows an item in the library. */
  itemLink(key: string): string;
}

export interface NoteContext {
  conversationId: string;
  links: LibraryLinks;
  /** Keys of the copies that the note has of its images. */
  images: Map<string, string>;
}

/** The first note of a long conversation is part 1. */
function fullTitle(title: string, part: number): string {
  return TITLE_PREFIX + title + (part > 1 ? ` (part ${part})` : "");
}

const heading = (title: string, part: number) => `<h1>${escapeHtml(fullTitle(title, part))}</h1>`;

export function newConversationNote(title: string, part = 1): string {
  return newNote(fullTitle(title, part));
}

/** Changes the title, unless the user has taken the heading out of the note. */
export function withTitle(note: string, title: string, part = 1): string {
  return note.replace(/<h1\b[^>]*>[\s\S]*?<\/h1>/, () => heading(title, part));
}

/** Reads the title of a conversation from its first note. Null if the heading is gone or has not changed. */
export function changedTitle(note: string, title: string, parser: DOMParser): string | null {
  return note.includes(heading(title, 1)) ? null : readTitle(parse(note, parser));
}

/** Tells the note of a conversation from a note that the user has copied an answer to. */
export function isConversationNote(note: string, tags: string[]): boolean {
  return note.includes(LINK_PREFIX) && (tags.includes(CONVERSATION_TAG) || /<h1\b[^>]*>Claude: /.test(note));
}

/** Adds HTML at the end of a note, inside of the element that Zotero puts around it. */
export function append(note: string, html: string): string {
  // Older versions of the format have no formulas.
  const current = note.replace(/(?<=data-schema-version=")\d+/, (version) => String(Math.max(9, Number(version))));
  const end = endOf(current);
  return `${current.slice(0, end).trimEnd()}\n${html}\n${current.slice(end)}`;
}

const endOf = (note: string) => /<\/div>\s*$/.exec(note)?.index ?? note.length;

/** Do two versions of a note only differ in the answers that two devices have added? */
export function haveSameText(note: string, other: string): boolean {
  return note.slice(0, newPart(note, other)) === other.slice(0, newPart(other, note));
}

/** Adds the answers that only the other version of a note has. The rest stays as it is in the first one. */
export function mergeNotes(note: string, other: string): string {
  const parts = [note.slice(newPart(note, other), endOf(note)), other.slice(newPart(other, note), endOf(other))];
  if (!parts[1]) return note;
  const time = (html: string) => Number(/\?time=(\d+)/.exec(html)?.[1] ?? 0);
  return parts
    .map((html) => html.trim())
    .filter(Boolean)
    .sort((a, b) => time(a) - time(b))
    .reduce((merged, html) => append(merged, html), note.slice(0, newPart(note, other)) + note.slice(endOf(note)));
}

/** Where the answers begin that the other version does not have. New ones are always at the end. */
function newPart(note: string, other: string): number {
  const known = new Set(questionsIn(other).map(({ questionId }) => questionId));
  const markers = [...note.matchAll(MARKER)];
  let start = endOf(note);
  for (let i = markers.length - 1; i >= 0 && !known.has(markers[i]![2]!); i--) {
    const end = markers[i]!.index;
    const heading = note.lastIndexOf("<h2", end);
    // The user can have removed the heading.
    start = heading > (markers[i - 1]?.index ?? -1) ? heading : note.lastIndexOf("<p", end);
  }
  return start;
}

/** A shorter version, for the rare exchange that is too long for a note. */
export function shortenExchange({ question, answer }: AnsweredExchange): AnsweredExchange {
  const attachments = question.attachments.slice(0, 20).map((attachment) => {
    if (attachment.kind === "image") return attachment;
    // The position has a rectangle for every line.
    const { position, ...source } = attachment.source;
    return { ...attachment, text: shorten(attachment.text, 1000), source };
  });
  const text = answerText(answer);
  const start = text.slice(0, 20_000);
  const end = Math.max(start.lastIndexOf("\n\n"), 10_000);
  const short = text === start ? text : `${start.slice(0, end)}\n\n*The rest of this answer is too long for a note.*`;
  const saved = answer.blocks.filter((block) => block.type === "tool" && block.item);
  return {
    question: { ...question, text: shorten(question.text, 3000), attachments },
    answer: { ...answer, blocks: [{ type: "text", text: short }, ...saved] },
  };
}

export function renderExchange({ question, answer }: AnsweredExchange, context: NoteContext): string {
  const text = question.text.trim() || DEFAULT_QUESTION;
  const heading = shorten(text.replace(/\s+/g, " "), HEADING_LIMIT);
  const parts = [`<h2>${escapeHtml(heading)}</h2>`];
  const { links, images } = context;
  for (const attachment of question.attachments) {
    parts.push(
      attachment.kind === "text"
        ? renderQuote(attachment, links)
        : renderImage(attachment, images.get(attachment.id), links),
    );
  }
  if (heading !== text) parts.push(paragraphs(text));
  parts.push(`<p>${renderMarker(question, answer, context)}</p>`);
  for (const part of answerParts(answer)) {
    const pageLink = (page: number) => links.pageLink(answer.attachmentKey, page);
    parts.push(
      typeof part === "string"
        ? markdownToHtml(part, { topHeading: 3, pageLink })
        : `<p>${link(links.itemLink(part.key), escapeHtml(`${ITEM_NAMES[part.kind]}: ${part.title}`))}</p>`,
    );
  }
  return parts.filter(Boolean).join("\n");
}

const ITEM_NAMES: Record<SavedItem["kind"], string> = { note: "Note", image: "Picture" };

/** Says which model answered and when. The link tells the plugin which question this is. */
function renderMarker(question: UserMessage, { model }: AssistantMessage, { conversationId }: NoteContext): string {
  const time = question.createdAt;
  const query = [`time=${time}`, ...(model ? [`model=${encodeURIComponent(model)}`] : [])].join("&");
  const date = new Date(time).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  const label = [model ? modelName(model) : "Claude", date].join(" · ");
  return link(`${LINK_PREFIX}${conversationId}/${question.id}?${query}`, escapeHtml(label));
}

const lines = (text: string) => escapeHtml(text.trim()).replace(/\s*\n\s*/g, "<br>");

const paragraphs = (text: string) =>
  text
    .split(/\n\s*\n/)
    .filter((part) => part.trim())
    .map((part) => `<p>${lines(part)}</p>`)
    .join("\n");

/** Where a selection comes from, in the form that the note editor uses to show it in the document. */
function sourceData(source: SourceLocation, links: LibraryLinks, own: object = {}): string {
  const { attachmentKey, position, ...place } = source;
  const data = {
    attachmentURI: links.fileURI(attachmentKey),
    color: QUOTE_COLOR,
    ...place,
    // The editor cannot go to a page without a position on it.
    position: position ?? { pageIndex: place.pageIndex ?? 0, rects: [[0, 0, 600, 800]] },
    ...own,
  };
  return escapeHtml(encodeURIComponent(JSON.stringify(data)));
}

function pageNote({ attachmentKey, pageIndex }: SourceLocation, links: LibraryLinks): string {
  const page = pageIndex === undefined ? null : links.pageLink(attachmentKey, pageIndex + 1);
  return page ? ` (${link(page.url, escapeHtml(`p. ${page.label}`))})` : "";
}

function renderQuote({ text, comment, source }: TextAttachment, links: LibraryLinks): string {
  const quote = `<span class="highlight" data-annotation="${sourceData(source, links)}">“${lines(text)}”</span>`;
  const parts = [`<p>${quote}${pageNote(source, links)}</p>`];
  if (comment?.trim()) parts.push(paragraphs(comment));
  return `<blockquote>\n${parts.join("\n")}\n</blockquote>`;
}

/** An image that has a copy in the note. */
export function renderImage(
  { origin, width, height, source }: ImageAttachment,
  key: string | undefined,
  links: LibraryLinks,
): string {
  if (!key) return "";
  const shownWidth = Math.max(1, Math.round(Math.min(MAX_IMAGE_WIDTH, width / IMAGE_SCALE)));
  const shownHeight = Math.max(1, Math.round((shownWidth * height) / width));
  const data = source ? ` data-annotation="${sourceData(source, links, { origin, width, height })}"` : "";
  return `<p><img alt="" width="${shownWidth}" height="${shownHeight}" data-attachment-key="${key}"${data}></p>`;
}

/** The questions in a note, without reading all of it. */
export function questionsIn(note: string): { conversationId: string; questionId: string }[] {
  return [...note.matchAll(MARKER)].map(([, conversationId, questionId]) => ({
    conversationId: conversationId!,
    questionId: questionId!,
  }));
}

/** Conversation, question and details in the link above an answer. */
const MARKER = new RegExp(String.raw`${LINK_PREFIX}([\w-]+)/([\w-]+)(?:\?([^"\s]*))?`, "g");

function parse(note: string, parser: DOMParser): Element[] {
  const { body } = parser.parseFromString(`<html><body>${note}</body></html>`, "text/html");
  return [...(body.querySelector("div[data-schema-version]") ?? body).children];
}

function readTitle(nodes: Element[]): string | null {
  const title = nodes.find(({ nodeName }) => nodeName === "H1")?.textContent ?? "";
  return title.replace(/\s+/g, " ").trim().replace(/^Claude:\s*/, "") || null;
}

/** Reads a conversation from its note, including what the user has changed there. */
export function parseNote(
  note: string,
  conversationId: string,
  parser: DOMParser,
  newId: () => string,
): { title: string | null; exchanges: AnsweredExchange[] } {
  const nodes = parse(note, parser);
  const sections = findExchanges(nodes).filter((section) => section.conversationId === conversationId);
  return { title: readTitle(nodes), exchanges: sections.map((section) => readExchange(section, newId)) };
}

interface Section {
  conversationId: string;
  questionId: string;
  details: URLSearchParams;
  head: Element[];
  answer: Element[];
}

/** An exchange starts at the last second-level heading before its marker. */
function findExchanges(nodes: Element[]): Section[] {
  const sections: (Section & { start: number; marker: number })[] = [];
  nodes.forEach((node, index) => {
    const href = node.querySelector(`a[href^="${LINK_PREFIX}"]`)?.getAttribute("href") ?? "";
    const [match] = href.matchAll(MARKER);
    if (!match) return;
    const previous = sections.at(-1)?.marker ?? -1;
    let start = index;
    for (let i = index - 1; i > previous; i--) {
      if (nodes[i]!.nodeName !== "H2") continue;
      start = i;
      break;
    }
    const [, conversationId, questionId, query] = match;
    sections.push({
      start,
      marker: index,
      conversationId: conversationId!,
      questionId: questionId!,
      details: new URLSearchParams(query),
      head: nodes.slice(start, index),
      answer: [],
    });
  });
  sections.forEach((section, index) => {
    section.answer = nodes.slice(section.marker + 1, sections[index + 1]?.start);
  });
  return sections;
}

function readExchange({ questionId, details, head, answer }: Section, newId: () => string): AnsweredExchange {
  const time = Number(details.get("time")) || 0;
  const model = details.get("model");
  const attachments: Attachment[] = [];
  const text: string[] = [];
  let heading = "";
  for (const node of head) {
    const quote = node.nodeName === "BLOCKQUOTE" && readQuote(node, newId);
    const images = [...node.querySelectorAll("img[data-attachment-key]")];
    if (quote) attachments.push(quote);
    else if (images.length) attachments.push(...images.map(readImage));
    else if (node.nodeName === "H2") heading = plainText(node);
    else text.push(plainText(node));
  }
  const answerFile = answer.map((node) => node.querySelector("a[href^='zotero://open']")).find(Boolean);
  const attachmentKey = keyIn(answerFile?.getAttribute("href"));
  return {
    question: {
      id: questionId,
      role: "user",
      text: text.join("\n\n").trim() || heading,
      attachments,
      createdAt: time,
    },
    answer: {
      id: newId(),
      role: "assistant",
      blocks: readAnswer(answer),
      state: "done",
      ...(model ? { model } : {}),
      ...(attachmentKey ? { attachmentKey } : {}),
      createdAt: time,
      finishedAt: time,
    },
  };
}

function readAnswer(nodes: Element[]): Block[] {
  const blocks: Block[] = [];
  let text: Element[] = [];
  const flush = () => {
    const markdown = htmlToMarkdown(text);
    if (markdown) blocks.push({ type: "text", text: markdown });
    text = [];
  };
  for (const node of nodes) {
    const item = readSavedItem(node);
    if (!item) {
      text.push(node);
      continue;
    }
    flush();
    const name = toolId(item.kind === "note" ? "save_note" : "save_picture");
    blocks.push({ type: "tool", id: item.key, name, detail: item.title, state: "done", item });
  }
  flush();
  return blocks;
}

/** A paragraph that is only a link to a note or a picture. */
function readSavedItem(node: Element): SavedItem | null {
  const href = node.querySelector('a[href^="zotero://select/"]')?.getAttribute("href");
  const key = keyIn(href);
  const match = /^(Note|Picture): (.+)$/s.exec(plainText(node));
  if (!key || !match) return null;
  return { key, kind: match[1] === "Note" ? "note" : "image", title: match[2]! };
}

function readQuote(node: Element, newId: () => string): TextAttachment | null {
  const quote = node.querySelector("span.highlight");
  const source = quote && readSource(quote).source;
  if (!source) return null;
  const comment = [...node.children].filter((child) => !child.contains(quote)).map(plainText);
  return {
    id: newId(),
    kind: "text",
    text: plainText(quote).replace(/^“|”$/g, ""),
    ...(comment.length ? { comment: comment.join("\n\n") } : {}),
    source,
  };
}

function readImage(image: Element): ImageAttachment {
  const { source, data } = readSource(image);
  // The position of a page in a note only says which page it is.
  if (data["origin"] === "page") delete source?.position;
  const size = (name: string) => Number(data[name]) || Math.round((Number(image.getAttribute(name)) || 1) * IMAGE_SCALE);
  return {
    // The copy in the note is the only one on this device.
    id: image.getAttribute("data-attachment-key")!,
    kind: "image",
    origin: ["region", "page", "annotation"].includes(data["origin"]) ? data["origin"] : "pasted",
    width: size("width"),
    height: size("height"),
    ...(source ? { source } : {}),
  };
}

function readSource(element: Element): { source?: SourceLocation; data: Record<string, any> } {
  try {
    const data = JSON.parse(decodeURIComponent(element.getAttribute("data-annotation") ?? ""));
    const attachmentKey = keyIn(data.attachmentURI);
    if (!attachmentKey) return { data };
    const pageIndex = data.pageIndex ?? data.position?.pageIndex;
    const source: SourceLocation = {
      attachmentKey,
      ...(typeof pageIndex === "number" ? { pageIndex } : {}),
      ...(data.pageLabel ? { pageLabel: String(data.pageLabel) } : {}),
      ...(data.position ? { position: data.position } : {}),
    };
    return { source, data };
  } catch {
    return { data: {} };
  }
}

/** The key at the end of an item's address. */
function keyIn(url: string | null | undefined): string | undefined {
  return /\/items\/([0-9A-Z]{8})\b/.exec(url ?? "")?.[1];
}

function plainText(node: Node): string {
  const read = (part: Node): string => {
    if (part.nodeName === "BR") return "\n";
    if (part.nodeType === 3) return (part.nodeValue ?? "").replace(/\s+/g, " ");
    return [...part.childNodes].map(read).join("");
  };
  return read(node).trim();
}
