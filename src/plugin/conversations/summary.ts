// Turns conversations about a paper into one note under it.

import type { Conversation, SavedItem } from "../../shared/types.ts";
import { modelFor } from "../claude/models.ts";
import { type Run, runOnce } from "../claude/run.ts";
import { type EncodedImage, encodeImage } from "../images.ts";
import { renderImage } from "../notes/conversation-note.ts";
import { copyImages, createNote, itemOf, libraryLinks, NOTE_TAG, saveOptions } from "../notes/library.ts";
import { markdownToHtml, newNote } from "../notes/markdown-html.ts";
import { type DocumentText, buildSummary, splitTitle, SUMMARY_PROMPT, summaryImages } from "./prompt.ts";
import { loadImage } from "./store.ts";

export interface SummaryRequest {
  /** All about the same paper. */
  conversations: [Conversation, ...Conversation[]];
  /** What the user wants the note to be like. Can be empty. */
  wish: string;
  /** The file that is open. */
  document: DocumentText;
  model: string;
  effort: string;
  /** Called as soon as Claude has begun to write. */
  onWriting(): void;
}

export interface Summary {
  item: SavedItem;
  /** False if the conversations were too long to use all of them. */
  isComplete: boolean;
}

/** Resolves to null if the user has stopped it. */
export async function saveSummary(run: Run, request: SummaryRequest): Promise<Summary | null> {
  const { wish, document, model, effort, onWriting } = request;
  const conversations = request.conversations.toSorted((a, b) => a.createdAt - b.createdAt);
  const { paper } = request.conversations[0];
  const paperItem = await itemOf(paper);
  if (!paperItem?.isEditable()) throw new Error("This library is read-only, so the note cannot be saved here.");

  const names = summaryImages(conversations);
  const images = new Map<string, EncodedImage>();
  for (const { id } of names.values()) {
    const data = await loadImage(paper, id);
    if (data) images.set(id, encodeImage(data));
  }
  const { content, isComplete } = buildSummary({ details: document.details, conversations, names, images, wish });
  const text = await runOnce(run, {
    systemPrompt: SUMMARY_PROMPT,
    content,
    model: await modelFor(model),
    effort,
    onText: onWriting,
  });
  if (run.stopped) return null;
  const { title, body } = splitTitle(text);
  if (!body) throw new Error("Claude has not written a note.");

  const links = libraryLinks(paper.libraryID);
  const file = mostFrequent(conversations.flatMap(filesOf)) ?? document.attachmentKey;
  const heading = title || paper.title;
  const render = (copies: Map<string, string>) =>
    newNote(
      heading,
      markdownToHtml(body, {
        topHeading: 2,
        pageLink: (page) => links.pageLink(file, page),
        image: (name) => {
          const image = names.get(name);
          return image ? renderImage(image, copies.get(image.id), links) : "";
        },
      }),
    );
  // An image needs a note that it can belong to.
  const note = await createNote(paperItem, render(new Map()), NOTE_TAG);
  const shown = [...names].filter(([name]) => body.includes(`(${name})`)).map(([, { id }]) => id);
  const copies = await copyImages(paper, shown, note);
  if (copies.size) {
    note.setNote(render(copies));
    await note.saveTx(saveOptions());
  }
  return { item: { key: note.key, kind: "note", title: heading }, isComplete };
}

/** The file that each answer is about. */
const filesOf = ({ messages }: Conversation): string[] =>
  messages.flatMap((message) => (message.role === "assistant" && message.attachmentKey) || []);

function mostFrequent(values: string[]): string | undefined {
  const count = (value: string) => values.filter((other) => other === value).length;
  return values.toSorted((a, b) => count(b) - count(a))[0];
}
