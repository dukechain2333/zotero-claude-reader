// The tools that Claude has while it answers a question about a paper. It can
// read what the user has collected about the paper and add to it, but it cannot
// change or delete anything that was there before.

import type { Conversation, SavedItem } from "../../shared/types.ts";
import type { Tool } from "../claude/mcp-protocol.ts";
import { encodeImage, renderSvg, shrink } from "../images.ts";
import { isConversationNote } from "../notes/conversation-note.ts";
import { htmlToMarkdown } from "../notes/html-markdown.ts";
import {
  attachPicture,
  canAddTo,
  canSaveFiles,
  createNote,
  filesOf,
  itemOf,
  libraryLinks,
  NOTE_TAG,
  notesOf,
  replacePicture,
} from "../notes/library.ts";
import { markdownToHtml, newNote } from "../notes/markdown-html.ts";
import { listConversations } from "../notes/sync.ts";
import { prefs } from "../prefs.ts";
import { describeConversation, shorten } from "./prompt.ts";

/** Claude Code cuts off longer results unless a tool asks for more. */
const MAX_RESULT = 120_000;
/** Longest edge of the picture that Claude gets back to check. */
const PREVIEW_EDGE = 900;

/**
 * The tools for one answer. `attachmentKey` is the file that is open, and
 * `onSaved` hears of everything that a tool has added to the library.
 */
export async function paperTools(
  conversation: Conversation,
  attachmentKey: string,
  onSaved: (useId: string, item: SavedItem) => void,
): Promise<Tool[]> {
  const { paper } = conversation;
  const item = await itemOf(paper);
  if (!item || !prefs.libraryTools) return [];

  const collection: Tool = {
    name: "read_collection",
    description:
      "Returns what the user has collected about this paper in Zotero: highlights with comments, notes, and earlier " +
      "conversations with you. Use it when the user refers to any of these, or wants them brought together.",
    inputSchema: { type: "object", properties: {} },
    maxResultLength: MAX_RESULT,
    run: async () => ({ text: await describeCollection(conversation, item) }),
  };
  if (!canAddTo(paper.libraryID)) return [collection];

  const note: Tool = {
    name: "save_note",
    description:
      "Saves a note under this paper in the user's Zotero library. Use it when the user asks for a note, or for " +
      "something to keep. The user reads the note later and without this conversation, so it has to make sense alone.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short title in the language of the note. Plain text without LaTeX." },
        markdown: {
          type: "string",
          description:
            "The note without its title. Markdown with ## headings, lists and tables, LaTeX math in $…$ and $$…$$, " +
            "and page references such as [p. 3].",
        },
      },
      required: ["title", "markdown"],
    },
    run: async ({ title, markdown }, useId) => {
      const name = requireText(title, "title");
      const body = markdownToHtml(requireText(markdown, "markdown"), {
        topHeading: 2,
        pageLink: (page) => libraryLinks(paper.libraryID).pageLink(attachmentKey, page),
      });
      const { key } = await createNote(item, newNote(name, body), NOTE_TAG);
      onSaved(useId, { key, kind: "note", title: name });
      return { text: "Saved. The user sees a card with the note, so do not repeat what is in it." };
    },
  };
  if (!canSaveFiles(paper.libraryID)) return [collection, note];

  /** Pictures from this answer, which nobody has used yet. */
  const pictures = new Map<string, any>();
  const picture: Tool = {
    name: "save_picture",
    description:
      "Draws an SVG picture and saves it as an image under this paper in the user's Zotero library. Use it when the " +
      "user asks for a picture, or when a diagram makes a structure, a process or a geometric idea much clearer than " +
      "words. You get the picture back to check it.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short title that says what the picture shows, in the user's language." },
        svg: {
          type: "string",
          description:
            "A complete <svg> element with a viewBox, on a white background. Use sans-serif text of at least 14 " +
            "units in a picture about 800 units wide, and leave enough room around it. Scripts, links to other files, " +
            "and LaTeX do not work, so write formulas with Unicode characters and <tspan>.",
        },
        replaces: {
          type: "string",
          description: "Only to correct a picture that you have just saved: the id that you got for it.",
        },
      },
      required: ["title", "svg"],
    },
    run: async ({ title, svg, replaces }, useId) => {
      const name = requireText(title, "title");
      const image = await renderSvg(requireText(svg, "svg"));
      const before = replaces ? pictures.get(String(replaces)) : undefined;
      if (replaces && !before) throw new Error(`You have not saved a picture with the id ${replaces} in this answer.`);
      const attachment = before ?? (await attachPicture(item, image.data, name));
      if (before) await replacePicture(before, image.data, name);
      pictures.set(attachment.key, attachment);
      onSaved(useId, { key: attachment.key, kind: "image", title: name });
      return {
        text:
          `Saved with the id ${attachment.key}. The user sees it above your next words. Check the picture: if text ` +
          "overlaps, is cut off or is wrong, save a corrected one that replaces it.",
        image: encodeImage(new Uint8Array(await (await shrink(image.data, PREVIEW_EDGE)).arrayBuffer())),
      };
    },
  };
  return [collection, note, picture];
}

function requireText(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`"${name}" is missing.`);
  return value.trim();
}

async function describeCollection(current: Conversation, item: any): Promise<string> {
  const notes = (await notesOf(item))
    .map((note) => ({ note, tags: note.getTags().map(({ tag }: { tag: string }) => tag) }))
    .filter(({ note, tags }) => !note.deleted && !isConversationNote(note.getNote(), tags));
  const conversations = (await listConversations(current.paper)).filter(({ id }) => id !== current.id);
  const annotations = await describeAnnotations(item);
  const parts = [
    ...(annotations ? [`<highlights>\n${annotations}\n</highlights>`] : []),
    ...notes.map(
      ({ note, tags }) => `<note${tags.includes(NOTE_TAG) ? ' by="you"' : ""}>\n${readNote(note.getNote())}\n</note>`,
    ),
    ...conversations.map(describeConversation),
  ];
  if (!parts.length) return "The user has no highlights, notes or other conversations about this paper yet.";
  return shorten(parts.join("\n\n"), MAX_RESULT);
}

/** One line for each annotation, with the page numbers that Claude knows from the text. */
async function describeAnnotations(item: any): Promise<string> {
  const annotations: any[] = filesOf(item)
    .filter((file) => !file.deleted && file.isFileAttachment())
    .flatMap((file) => file.getAnnotations());
  await Zotero.Items.loadDataTypes(annotations);
  return annotations
    .map(({ annotationType, annotationText, annotationComment, annotationPosition }) => {
      const { pageIndex } = JSON.parse(annotationPosition);
      const parts = [
        annotationText ? `“${annotationText}”` : `(${annotationType})`,
        pageIndex === undefined ? "" : `[p. ${pageIndex + 1}]`,
        annotationComment ? `— ${annotationComment}` : "",
      ];
      return `- ${parts.filter(Boolean).join(" ").replace(/\s+/g, " ")}`;
    })
    .join("\n");
}

function readNote(html: string): string {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  return htmlToMarkdown((body.querySelector("div[data-schema-version]") ?? body).childNodes);
}
