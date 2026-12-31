// Keeps every conversation in a Zotero note as well. Zotero syncs the note, so
// the plugin can read the conversation again on the user's other devices.
//
// A note belongs to the user. The plugin only adds answers at its end, never
// writes an answer twice, and does not take edits back into the conversation.
// It only changes the rest when the user removes something with the plugin.

import { answerParts, type Exchange, toExchanges } from "../../shared/messages.ts";
import type { Conversation, Message, PaperRef } from "../../shared/types.ts";
import { type Removals, withoutRemoved } from "../conversations/removals.ts";
import {
  adoptConversations,
  deleteConversation,
  loadConversations,
  notifyChange,
  paperId,
  papersChangedSince,
  replaceMessages,
  saveConversation,
} from "../conversations/store.ts";
import { logError, newId } from "../env.ts";
import { prefs } from "../prefs.ts";
import { paperOf } from "../reader/document.ts";
import { mergeConflicts } from "./conflicts.ts";
import {
  type AnsweredExchange,
  append,
  changedTitle,
  CONVERSATION_TAG,
  isConversationNote,
  isEmptyNote,
  newConversationNote,
  parseNote,
  questionsIn,
  removalsIn,
  removeFromNote,
  renderExchange,
  shortenExchange,
  withTitle,
} from "./conversation-note.ts";
import {
  canKeepNotes,
  copyImages,
  createNote,
  formerKeys,
  itemOf,
  libraryLinks,
  notesOf,
  papersOfNote,
  saveOptions,
} from "./library.ts";

/**
 * Longer conversations go on in another note. Every new answer uploads its note
 * again, and Zotero's server takes notes of up to 500,000 characters.
 */
const MAX_NOTE_BYTES = 180_000;
const STARTUP_DELAY_MS = 10_000;
/** Zotero reports several changes when it syncs, or while the user types. */
const CHANGE_DELAY_MS = 500;

/** The papers whose notes were read since Zotero started. */
const opened = new Map<string, { paper: PaperRef; ready: Promise<void> }>();
const queues = new Map<string, Promise<unknown>>();

/** Runs one task after the other for each paper, so that they do not undo each other's changes. */
function enqueue(paper: PaperRef, task: () => Promise<void>): Promise<void> {
  const id = paperId(paper);
  const result = (queues.get(id) ?? Promise.resolve()).then(task);
  queues.set(id, result.catch(() => {}));
  return result;
}

/** All conversations about a paper, newest first. */
export async function listConversations(paper: PaperRef): Promise<Conversation[]> {
  const id = paperId(paper);
  if (!opened.has(id)) {
    opened.set(id, { paper, ready: enqueue(paper, () => openPaper(paper)).catch(logError) });
  }
  await opened.get(id)!.ready;
  const conversations = await loadConversations(paper);
  return [...conversations.values()]
    .filter(({ notes }) => !notes?.trashed)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

async function openPaper(paper: PaperRef): Promise<void> {
  const item = await itemOf(paper);
  if (!item) return;
  for (const key of formerKeys(item)) {
    await adoptConversations(paper, key);
    opened.delete(paperId({ ...paper, key }));
  }
  await readNotes(paper);
}

// From notes to conversations

/** Brings the conversations about a paper up to date with its notes. */
async function readNotes(paper: PaperRef): Promise<void> {
  const item = await itemOf(paper);
  if (!item) return;
  const conversations = await loadConversations(paper);
  const found = new Map<string, any[]>();
  for (const note of await notesOf(item)) {
    const html: string = note.getNote();
    if (!isConversationNote(html, note.getTags().map(({ tag }: { tag: string }) => tag))) continue;
    for (const id of new Set(questionsIn(html).map(({ conversationId }) => conversationId))) {
      found.set(id, [...(found.get(id) ?? []), note]);
    }
  }
  let changed = false;
  for (const [id, notes] of found) {
    if (await readConversation(paper, id, notes, conversations.get(id))) changed = true;
  }
  for (const conversation of [...conversations.values()]) {
    if (!conversation.notes?.keys.length || found.has(conversation.id)) continue;
    changed = true;
    if (conversation.notes.trashed) {
      // The note was in the trash before, so the user wanted it gone.
      await deleteConversation(conversation);
    } else {
      conversation.notes = { ...conversation.notes, keys: [] };
      await saveConversation(conversation);
    }
  }
  if (changed) notifyChange(paper);
}

/** Returns true if the conversation has changed. */
async function readConversation(
  paper: PaperRef,
  id: string,
  notes: any[],
  local: Conversation | undefined,
): Promise<boolean> {
  const kept = notes.filter((note) => !note.deleted);
  if (!kept.length) {
    if (!local || local.notes?.trashed) return false;
    local.notes = { keys: notes.map(({ key }) => key), questions: local.notes?.questions ?? [], trashed: true };
    await saveConversation(local);
    return true;
  }

  const conversation = local ?? emptyConversation(paper, id);
  const texts: string[] = kept.map((note) => note.getNote());
  const removals = texts.map(removalsIn);
  const removed = removals.flatMap(({ questions }) => questions);
  const messages = withoutRemoved(conversation.messages, {
    questions: removed,
    marks: removals.flatMap(({ marks }) => marks),
  });
  const hasRemoved = messages !== conversation.messages;
  if (hasRemoved) await replaceMessages(conversation, messages);
  const written = conversation.notes?.questions ?? [];
  const known = new Set([...written, ...removed, ...conversation.messages.map((message) => message.id)]);
  const questions = texts
    .flatMap(questionsIn)
    .filter(({ conversationId }) => conversationId === id)
    .map(({ questionId }) => questionId);
  const link = { keys: kept.map(({ key }) => key), questions: [...new Set([...written, ...questions])] };
  const missing = new Set(questions.filter((question) => !known.has(question)));
  const title = changedTitle(texts[0]!, conversation.title, new DOMParser());
  if (!missing.size && !title && JSON.stringify(link) === JSON.stringify(conversation.notes)) return hasRemoved;

  if (missing.size) {
    const exchanges = texts
      .flatMap((text) => parseNote(text, id, new DOMParser(), newId).exchanges)
      .filter(({ question }) => missing.delete(question.id));
    if (!exchanges.length) return hasRemoved;
    conversation.messages = addExchanges(conversation.messages, exchanges);
    // Claude Code does not know these answers. The next question repeats the conversation to it.
    conversation.session = null;
    conversation.updatedAt = Math.max(conversation.updatedAt, ...exchanges.map(({ question }) => question.createdAt));
  }
  if (!local) conversation.createdAt = conversation.messages[0]!.createdAt;
  conversation.title = title ?? (conversation.title || "Untitled");
  conversation.notes = link;
  await saveConversation(conversation);
  return true;
}

function emptyConversation(paper: PaperRef, id: string): Conversation {
  return {
    schema: 1,
    id,
    paper,
    title: "",
    location: { type: "none" },
    session: null,
    model: prefs.model,
    effort: prefs.effort,
    messages: [],
    createdAt: 0,
    updatedAt: 0,
  };
}

/** Puts each question where it belongs by its time. */
function addExchanges(messages: Message[], exchanges: AnsweredExchange[]): Message[] {
  const result = [...messages];
  for (const { question, answer } of exchanges) {
    const next = result.findIndex(({ role, createdAt }) => role === "user" && createdAt > question.createdAt);
    result.splice(next < 0 ? result.length : next, 0, question, answer);
  }
  return result;
}

// From conversations to notes

/**
 * Adds new answers to the note of a conversation.
 *
 * An answer that the user stopped, or that failed halfway, has to wait until it
 * is clear that they will not ask again.
 */
export function saveToNote(conversation: Conversation, isOver = false): Promise<void> {
  return enqueue(conversation.paper, () => writeNotes(conversation, isOver));
}

async function writeNotes(conversation: Conversation, isOver: boolean): Promise<void> {
  const { paper } = conversation;
  const item = await itemOf(paper);
  if (!item || item.deleted || !canKeepNotes(item.libraryID)) return;
  if ((await loadConversations(paper)).get(conversation.id) !== conversation) return;

  const finished = toExchanges(conversation.messages).filter(
    (exchange, index, { length }): exchange is AnsweredExchange =>
      isFinished(exchange) && (exchange.answer?.state === "done" || isOver || index < length - 1),
  );
  const written = new Set(conversation.notes?.questions);
  const pending = finished.filter(({ question }) => !written.has(question.id));
  const notes = notesByKey(conversation);
  const kept = notes.filter((note) => !note.deleted);
  if (!pending.length || (notes.length && !kept.length)) return;

  let note = kept.at(-1);
  let size = note ? byteLength(note.getNote()) : 0;
  let batch: AnsweredExchange[] = [];
  const write = async () => {
    if (batch.length) await addToNote(conversation, item, note, batch);
    note = undefined;
    size = 0;
    batch = [];
  };
  // When the user has erased the note, the next one has everything again.
  for (const exchange of kept.length ? pending : finished) {
    const [prepared, length] = await prepare(conversation, item, exchange);
    if (size && size + length > MAX_NOTE_BYTES) await write();
    batch.push(prepared);
    size += length;
  }
  await write();
}

function isFinished({ answer }: Exchange): boolean {
  return answer !== undefined && answer.state !== "running" && answerParts(answer).length > 0;
}

function notesByKey({ paper, notes }: Conversation): any[] {
  return (notes?.keys ?? []).map((key) => Zotero.Items.getByLibraryAndKey(paper.libraryID, key)).filter(Boolean);
}

const byteLength = (text: string) => new TextEncoder().encode(text).length;

/** Completes an exchange for its note, and measures it. */
async function prepare(
  conversation: Conversation,
  item: any,
  { question, answer }: AnsweredExchange,
): Promise<[AnsweredExchange, number]> {
  const attachmentKey =
    answer.attachmentKey ??
    // Before version 0.2, an answer did not say which file was open.
    question.attachments.find(({ source }) => source)?.source?.attachmentKey ??
    Object.keys(conversation.session?.context ?? {})[0] ??
    (item.isRegularItem() ? (await item.getBestAttachment())?.key : item.key);
  const exchange = { question, answer: { ...answer, attachmentKey } };
  const measure = (value: AnsweredExchange) => byteLength(render(conversation, "", [value], new Map()));
  const length = measure(exchange);
  if (length <= MAX_NOTE_BYTES) return [exchange, length];
  const short = shortenExchange(exchange);
  return [short, measure(short)];
}

function render(
  { id, paper: { libraryID } }: Conversation,
  note: string,
  exchanges: AnsweredExchange[],
  images: Map<string, string>,
): string {
  const context = { conversationId: id, links: libraryLinks(libraryID), images };
  return exchanges.reduce((html, exchange) => append(html, renderExchange(exchange, context)), note);
}

/** Adds exchanges to a note, or to a new one. */
async function addToNote(
  conversation: Conversation,
  item: any,
  existing: any,
  exchanges: AnsweredExchange[],
): Promise<void> {
  const keys = notesByKey(conversation).map(({ key }) => key);
  // Every note says what the user has deleted before.
  const deleted = { questions: deletedQuestions(conversation), marks: [] };
  const empty = newConversationNote(conversation.title, keys.length + 1);
  const start = (images: Map<string, string>) => removeFromNote(render(conversation, empty, exchanges, images), deleted);
  // An image needs a note that it can belong to.
  const note = existing ?? (await createNote(item, start(new Map()), CONVERSATION_TAG));
  const images = await copyImages(conversation.paper, exchanges.flatMap(imagesIn), note);
  if (existing || images.size) {
    note.setNote(existing ? render(conversation, note.getNote(), exchanges, images) : start(images));
    await note.saveTx(saveOptions());
  }
  conversation.notes = {
    keys: existing ? keys : [...keys, note.key],
    questions: [...new Set([...(conversation.notes?.questions ?? []), ...exchanges.map(({ question }) => question.id)])],
  };
  await saveConversation(conversation);
  notifyChange(conversation.paper);
}

const imagesIn = ({ question }: AnsweredExchange): string[] =>
  question.attachments.filter(({ kind }) => kind === "image").map(({ id }) => id);

/** Questions that were written to a note, and are not in the conversation any more. */
function deletedQuestions({ messages, notes }: Conversation): string[] {
  const left = new Set(messages.map(({ id }) => id));
  return (notes?.questions ?? []).filter((id) => !left.has(id));
}

/** Changes the text of the notes that a conversation is in. Returns those that are different now. */
async function changeNotes(
  conversation: Conversation,
  change: (note: string, part: number) => string,
): Promise<any[]> {
  const changed: any[] = [];
  for (const [index, note] of notesByKey(conversation).entries()) {
    if (note.deleted || !note.isEditable()) continue;
    const before: string = note.getNote();
    const after = change(before, index + 1);
    if (after === before) continue;
    note.setNote(after);
    await note.saveTx(saveOptions());
    changed.push(note);
  }
  return changed;
}

export async function renameNotes(conversation: Conversation): Promise<void> {
  await enqueue(conversation.paper, async () => {
    await changeNotes(conversation, (note, part) => withTitle(note, conversation.title, part));
  });
}

/** Removes marks and questions from a conversation, here and on the user's other devices. */
export async function removeFrom(conversation: Conversation, removals: Removals): Promise<void> {
  await replaceMessages(conversation, withoutRemoved(conversation.messages, removals));
  notifyChange(conversation.paper);
  await enqueue(conversation.paper, async () => {
    for (const note of await changeNotes(conversation, (text) => removeFromNote(text, removals))) {
      if (!isEmptyNote(note.getNote())) {
        await Zotero.Notes.deleteUnusedEmbeddedImages(note);
        continue;
      }
      // The conversation goes on without this note. If there is no other one, the next answer creates it.
      const { keys, questions } = conversation.notes!;
      conversation.notes = { keys: keys.filter((key) => key !== note.key), questions };
      await saveConversation(conversation);
      await Zotero.Items.trashTx([note.id]);
    }
  });
}

/** The first note of a conversation, or null if it is only on this computer. */
export function noteOf(conversation: Conversation): any {
  return notesByKey(conversation).find((note) => !note.deleted) ?? null;
}

/**
 * Deletes a conversation. If it has a note, that goes to Zotero's trash, here
 * and on the user's other devices, and the conversation returns if the user
 * restores it.
 */
export async function removeConversation(conversation: Conversation): Promise<void> {
  const notes = notesByKey(conversation).filter((note) => !note.deleted);
  if (!notes.length) return deleteConversation(conversation);
  await enqueue(conversation.paper, async () => {
    await Zotero.Items.trashTx(notes.map(({ id }) => id));
    conversation.notes = { ...conversation.notes!, trashed: true };
    await saveConversation(conversation);
  });
  notifyChange(conversation.paper);
}

// While Zotero runs

let stopFollowing: (() => void)[] = [];
const timers = new Map<string, number>();

/** Follows changes to notes, and catches up with answers that are not in a note yet. */
export function startSync(): void {
  const observer = Zotero.Notifier.registerObserver(
    {
      notify: (_event: string, _type: string, ids: number[], extraData: any) => {
        if (opened.size) followChange(ids, extraData).catch(logError);
      },
    },
    ["item"],
    "claude-reader",
  );
  const startup = setTimeout(() => catchUp().catch(logError), STARTUP_DELAY_MS);
  const settings = () => [prefs.keepNotes, prefs.keepNotes && prefs.keepGroupNotes];
  let before = settings();
  const stopObserving = prefs.observe(() => {
    const after = settings();
    if (after.some((on, index) => on && !before[index])) {
      prefs.setNotesCheckedAt(0);
      catchUp().catch(logError);
    }
    before = after;
  });
  stopFollowing = [
    mergeConflicts(),
    () => Zotero.Notifier.unregisterObserver(observer),
    () => clearTimeout(startup),
    stopObserving,
    () => timers.forEach((timer) => clearTimeout(timer)),
  ];
}

export function stopSync(): void {
  for (const stop of stopFollowing.splice(0)) stop();
}

/** Writes what is not in a note yet, for example because Zotero was closed too early. */
async function catchUp(): Promise<void> {
  if (!prefs.keepNotes) return;
  const start = Date.now();
  let complete = true;
  for (const paper of await papersChangedSince(prefs.notesCheckedAt)) {
    for (const conversation of await listConversations(paper)) {
      try {
        await saveToNote(conversation, true);
      } catch (error) {
        logError(error);
        complete = false;
      }
    }
  }
  if (complete) prefs.setNotesCheckedAt(start);
}

const isOpen = (file: any) => Zotero.Reader._readers.some(({ itemID }: { itemID: number }) => itemID === file.id);

async function followChange(ids: number[], extraData: any): Promise<void> {
  const changed = new Map<string, PaperRef>();
  const erased = new Set<string>();
  for (const id of ids) {
    const item = Zotero.Items.get(id);
    if (!item) erased.add(extraData?.[id]?.key);
    else if (item.isNote()) {
      for (const paper of papersOfNote(item).map(paperOf)) changed.set(paperId(paper), paper);
    } else if (item.isAttachment() && !opened.has(paperId(paperOf(item))) && isOpen(item)) {
      // The file belongs to another item now, for example because the user has just created one for it.
      await listConversations(paperOf(item));
      notifyChange(paperOf(item));
    }
  }
  if (erased.size) {
    for (const [id, { paper }] of opened) {
      const conversations = [...(await loadConversations(paper)).values()];
      if (conversations.some(({ notes }) => notes?.keys.some((key) => erased.has(key)))) changed.set(id, paper);
    }
  }
  for (const [id, paper] of changed) {
    if (!opened.has(id)) continue;
    clearTimeout(timers.get(id));
    const read = () => {
      timers.delete(id);
      enqueue(paper, () => readNotes(paper)).catch(logError);
    };
    timers.set(id, setTimeout(read, CHANGE_DELAY_MS));
  }
}
