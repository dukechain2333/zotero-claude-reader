// The tools with which Claude reads what the user has collected about a paper,
// and adds notes and pictures.

import type { Conversation } from "../../shared/types.ts";
import type { Tool } from "../claude/mcp-protocol.ts";
import { describeConversation, shorten } from "../conversations/prompt.ts";
import { inputOf, MAX_RESULT, requireText, text, type ToolContext } from "../conversations/tools.ts";
import { encodeImage, renderSvg, shrink } from "../images.ts";
import { replaceNote } from "../library/changes.ts";
import { findCollection, findItem, placeAt, readNote, refOf, titleOf } from "../library/read.ts";
import { paperOf } from "../reader/document.ts";
import { isConversationNote } from "./conversation-note.ts";
import {
  attachPicture,
  canAddTo,
  createLooseNote,
  createNote,
  filesOf,
  libraryLinks,
  NOTE_TAG,
  notesOf,
  replacePicture,
} from "./library.ts";
import { markdownToHtml, newNote } from "./markdown-html.ts";
import { listConversations } from "./sync.ts";

/** Longest edge of the picture that Claude gets back to check. */
const PREVIEW_EDGE = 900;

/** The paper that is open in a conversation about it. */
export interface OpenPaper {
  item: any;
  attachmentKey: string;
}

/** The tools for one answer. `open` is null in a conversation about the library. */
export function noteTools(context: ToolContext, open: OpenPaper | null): Tool[] {
  const { conversation, place, report, applyChange } = context;

  const read: Tool = {
    name: "read_notes",
    description:
      (open
        ? "Returns what the user has collected about this paper, or about another item: "
        : "Returns the text of a note, or what the user has collected about an item: ") +
      "highlights with comments, notes, and earlier conversations with you. Use it when the user refers to any of " +
      "these, or wants them brought together.",
    isReadOnly: true,
    inputSchema: inputOf(
      { item: text(open ? "Key of another item or of a note." : "Key of the item or the note.") },
      open ? [] : ["item"],
    ),
    maxResultLength: MAX_RESULT,
    run: async ({ item: ref }, useId) => {
      const item = ref ? await findItem(ref) : open?.item;
      if (!item) throw new Error("Say which item you mean.");
      if (ref) report(useId, { detail: titleOf(item) });
      return { text: item.isNote() ? readNote(item.getNote()) : await describeCollected(conversation, item) };
    },
  };

  const write: Tool = {
    name: "save_note",
    description:
      (open
        ? "Saves a note under this paper in the user's Zotero library. "
        : "Saves a note in the user's Zotero library, under an item or on its own. ") +
      "Use it when the user asks for a note, or for something to keep. The user reads the note later and without this " +
      "conversation, so it has to make sense alone.",
    inputSchema: inputOf(
      {
        title: text("Short title in the language of the note. Plain text without LaTeX."),
        markdown: text(
          "The note without its title. Markdown with ## headings, lists and tables, LaTeX math in $…$ and $$…$$, " +
            "page references such as [p. 3], and links to items in the library.",
        ),
        item: text(open ? "Key of another item to put the note under." : "Key of the item to put the note under."),
        ...(open ? {} : { collection: text(`For a note without an item: the collection. Default: ${place.name}.`) }),
        replaces: text(
          "Key of a note that this one replaces. Read it first, and keep what the user wants to keep. Pictures in it are lost.",
        ),
      },
      ["title", "markdown"],
    ),
    run: async ({ title, markdown, item: ref, collection, replaces }, useId) => {
      const name = requireText(title, "title");
      const source = requireText(markdown, "markdown");
      const former = replaces ? await findNote(replaces) : null;
      const parent = former ? former.parentItem : ref ? await findItem(ref) : open?.item;
      const target = parent ?? former;
      const at = target
        ? { libraryID: target.libraryID, name: titleOf(target) }
        : collection
          ? placeAt(place.libraryID, await findCollection(collection, place.libraryID))
          : place;
      const isHere = open !== null && parent === open.item;
      const file = isHere ? open.attachmentKey : (await parent?.getBestAttachment?.())?.key;
      const links = libraryLinks(at.libraryID);
      const html = newNote(name, markdownToHtml(source, { topHeading: 2, pageLink: (page) => links.pageLink(file, page) }));

      let note = former;
      if (former) {
        await applyChange(replaceNote(former, html));
      } else {
        await applyChange({
          title: `Add the note “${name}” to “${at.name}”`,
          details: [],
          isAdditive: canAddTo(at.libraryID),
          apply: async () => {
            note = parent ? await createNote(parent, html, NOTE_TAG) : await createLooseNote(at, html, NOTE_TAG);
          },
        });
      }
      report(useId, {
        item: {
          key: note.key,
          kind: "note",
          title: name,
          ...(isHere ? {} : { place: { libraryID: at.libraryID, name: at.name } }),
        },
      });
      return { text: "Saved. The user sees a card with the note, so do not repeat what is in it." };
    },
  };

  /** Pictures from this answer, which nobody has used yet. */
  const pictures = new Map<string, any>();
  const draw = ({ item }: OpenPaper): Tool => ({
    name: "save_picture",
    description:
      "Draws an SVG picture and saves it as an image under this paper in the user's Zotero library. Use it when the " +
      "user asks for a picture, or when a diagram makes a structure, a process or a geometric idea much clearer than " +
      "words. You get the picture back to check it.",
    inputSchema: inputOf(
      {
        title: text("Short title that says what the picture shows, in the user's language."),
        svg: text(
          "A complete <svg> element with a viewBox, on a white background. Use sans-serif text of at least 14 " +
            "units in a picture about 800 units wide, and leave enough room around it. Scripts, links to other files, " +
            "and LaTeX do not work, so write formulas with Unicode characters and <tspan>.",
        ),
        replaces: text("Only to correct a picture that you have just saved: the id that you got for it."),
      },
      ["title", "svg"],
    ),
    run: async ({ title, svg, replaces }, useId) => {
      const name = requireText(title, "title");
      const image = await renderSvg(requireText(svg, "svg"));
      const before = replaces ? pictures.get(String(replaces)) : undefined;
      if (replaces && !before) throw new Error(`You have not saved a picture with the id ${replaces} in this answer.`);
      const save = async () => {
        const attachment = before ?? (await attachPicture(item, image.data, name));
        if (before) await replacePicture(before, image.data, name);
        pictures.set(attachment.key, attachment);
        report(useId, { item: { key: attachment.key, kind: "image", title: name } });
        return attachment.key;
      };
      let key = before?.key;
      if (before) await save();
      else {
        await applyChange({
          title: `Add the picture “${name}” to “${titleOf(item)}”`,
          details: [],
          isAdditive: canAddTo(item.libraryID),
          apply: async () => void (key = await save()),
        });
      }
      return {
        text:
          `Saved with the id ${key}. The user sees it above your next words. Check the picture: if text ` +
          "overlaps, is cut off or is wrong, save a corrected one that replaces it.",
        image: encodeImage(new Uint8Array(await (await shrink(image.data, PREVIEW_EDGE)).arrayBuffer())),
      };
    },
  });

  const library = Zotero.Libraries.get(open ? open.item.libraryID : place.libraryID);
  if (!library.editable) return [read];
  return [read, write, ...(open && library.filesEditable ? [draw(open)] : [])];
}

async function findNote(ref: unknown): Promise<any> {
  const note = await findItem(ref);
  if (!note.isNote()) throw new Error(`[${refOf(note)}] is not a note.`);
  if (isConversationNote(note.getNote(), tagsOf(note))) throw new Error("This note keeps a conversation, so its text cannot be replaced.");
  return note;
}

const tagsOf = (item: any): string[] => item.getTags().map(({ tag }: { tag: string }) => tag);

async function describeCollected(current: Conversation, item: any): Promise<string> {
  const notes = (await notesOf(item)).filter((note) => !note.deleted && !isConversationNote(note.getNote(), tagsOf(note)));
  const conversations = (await listConversations(paperOf(item))).filter(({ id }) => id !== current.id);
  const annotations = await describeAnnotations(item);
  const parts = [
    ...(annotations ? [`<highlights>\n${annotations}\n</highlights>`] : []),
    ...notes.map((note) => {
      const author = tagsOf(note).includes(NOTE_TAG) ? ' by="you"' : "";
      return `<note key="${refOf(note)}"${author}>\n${readNote(note.getNote())}\n</note>`;
    }),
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
