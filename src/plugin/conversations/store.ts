// Conversations on disk, one folder per paper:
//
//   claude-reader/papers/<library>-<item key>/
//     conversations/<id>.json
//     images/<id>.png          captured regions and pages
//     text/<attachment>.txt    the only folder Claude can read from here
//
// The plugin keeps its own copy because Claude Code deletes old sessions. The
// notes in notes/sync.ts are for the user's other devices.

import type { Conversation, Message, PaperRef } from "../../shared/types.ts";
import { dataDir, logError, newId, readJSON, writeJSON } from "../env.ts";
import { readNoteImage } from "../notes/library.ts";

const cache = new Map<string, Promise<Map<string, Conversation>>>();
const listeners = new Set<(paper: PaperRef) => void>();

/** Calls the listener whenever something about the conversations of a paper has changed. */
export function onConversationsChange(listener: (paper: PaperRef) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notifyChange(paper: PaperRef): void {
  for (const listener of listeners) listener(paper);
}

export function paperId(paper: PaperRef): string {
  return `${paper.libraryID}-${paper.key}`;
}

export function textDir(paper: PaperRef): string {
  return dataDir("papers", paperId(paper), "text");
}

function conversationPath(conversation: Conversation): string {
  return dataDir("papers", paperId(conversation.paper), "conversations", `${conversation.id}.json`);
}

function imagePath(paper: PaperRef, imageId: string): string {
  return dataDir("papers", paperId(paper), "images", `${imageId}.png`);
}

async function load(paper: PaperRef): Promise<Map<string, Conversation>> {
  const conversations = new Map<string, Conversation>();
  let allReadable = true;
  for (const path of await listFiles(dataDir("papers", paperId(paper), "conversations"), ".json")) {
    const conversation = await readJSON<Conversation>(path);
    if (conversation?.schema === 1) conversations.set(conversation.id, afterRestart(conversation));
    else allReadable = false;
  }
  if (allReadable) await removeUnusedImages(paper, [...conversations.values()]);
  return conversations;
}

/** Captures that were never sent stay behind when Zotero closes. */
async function removeUnusedImages(paper: PaperRef, conversations: Conversation[]): Promise<void> {
  const used = new Set(conversations.flatMap(imagesOf).map((id) => imagePath(paper, id)));
  for (const path of await listFiles(dataDir("papers", paperId(paper), "images"), ".png")) {
    if (!used.has(path)) await IOUtils.remove(path);
  }
}

function imagesOf(conversation: Conversation): string[] {
  return conversation.messages
    .flatMap((message) => (message.role === "user" ? message.attachments : []))
    .filter((attachment) => attachment.kind === "image")
    .map((attachment) => attachment.id);
}

async function listFiles(dir: string, extension: string): Promise<string[]> {
  if (!(await IOUtils.exists(dir))) return [];
  const paths: string[] = await IOUtils.getChildren(dir);
  return paths.filter((path) => path.endsWith(extension));
}

/** An answer that was still running when Zotero closed will never finish. */
function afterRestart(conversation: Conversation): Conversation {
  return {
    ...conversation,
    messages: conversation.messages.map((message) =>
      message.role === "assistant" && message.state === "running"
        ? { ...message, state: "stopped", activity: undefined }
        : message,
    ),
  };
}

/** The conversations about a paper that are on this computer, by id. */
export function loadConversations(paper: PaperRef): Promise<Map<string, Conversation>> {
  const id = paperId(paper);
  let conversations = cache.get(id);
  if (!conversations) {
    conversations = load(paper);
    cache.set(id, conversations);
  }
  return conversations;
}

export async function saveConversation(conversation: Conversation): Promise<void> {
  (await loadConversations(conversation.paper)).set(conversation.id, conversation);
  await writeJSON(conversationPath(conversation), conversation);
}

/** Saves other messages in place of the ones before, and deletes the images that only those had. */
export async function replaceMessages(conversation: Conversation, messages: Message[]): Promise<void> {
  const before = imagesOf(conversation);
  conversation.messages = messages;
  const used = new Set(imagesOf(conversation));
  await saveConversation(conversation);
  for (const id of before) if (!used.has(id)) await deleteImage(conversation.paper, id);
}

/** Takes over the conversations from when the paper had another key. */
export async function adoptConversations(paper: PaperRef, formerKey: string): Promise<void> {
  const former = { ...paper, key: formerKey };
  if (formerKey === paper.key || !(await IOUtils.exists(dataDir("papers", paperId(former))))) return;
  const [found, conversations] = await Promise.all([loadConversations(former), loadConversations(paper)]);
  const images = dataDir("papers", paperId(paper), "images");
  await IOUtils.makeDirectory(images, { ignoreExisting: true, createAncestors: true });
  for (const path of await listFiles(dataDir("papers", paperId(former), "images"), ".png")) {
    await IOUtils.move(path, PathUtils.join(images, PathUtils.filename(path)));
  }
  for (const conversation of found.values()) {
    if (conversations.has(conversation.id)) continue;
    const formerPath = conversationPath(conversation);
    conversation.paper = paper;
    await saveConversation(conversation);
    await IOUtils.remove(formerPath);
  }
  found.clear();
}

/** The papers whose conversations have changed since a point in time. */
export async function papersChangedSince(time: number): Promise<PaperRef[]> {
  const papers: PaperRef[] = [];
  const root = dataDir("papers");
  const folders: string[] = (await IOUtils.exists(root)) ? await IOUtils.getChildren(root) : [];
  for (const folder of folders) {
    for (const path of await listFiles(PathUtils.join(folder, "conversations"), ".json")) {
      if ((await IOUtils.stat(path)).lastModified < time) continue;
      const conversation = await readJSON<Conversation>(path);
      if (!conversation) continue;
      papers.push(conversation.paper);
      break;
    }
  }
  return papers;
}

/** Deletes the plugin's copy. The session in Claude Code is left alone. */
export async function deleteConversation(conversation: Conversation): Promise<void> {
  (await loadConversations(conversation.paper)).delete(conversation.id);
  await IOUtils.remove(conversationPath(conversation), { ignoreAbsent: true });
  for (const id of imagesOf(conversation)) await deleteImage(conversation.paper, id);
  notifyChange(conversation.paper);
}

export async function saveImage(paper: PaperRef, data: Uint8Array): Promise<string> {
  // Loading removes unused images. Let it finish, or it might remove this one.
  await loadConversations(paper);
  const id = newId();
  const path = imagePath(paper, id);
  await IOUtils.makeDirectory(PathUtils.parent(path), { ignoreExisting: true, createAncestors: true });
  await IOUtils.write(path, data);
  return id;
}

/** Ids of images that are only in a note. They came from another device. */
const NOTE_IMAGE = /^[0-9A-Z]{8}$/;

export async function loadImage(paper: PaperRef, imageId: string): Promise<Uint8Array | null> {
  if (NOTE_IMAGE.test(imageId)) return readNoteImage(paper.libraryID, imageId);
  try {
    return await IOUtils.read(imagePath(paper, imageId));
  } catch (error) {
    logError(error);
    return null;
  }
}

export async function deleteImage(paper: PaperRef, imageId: string): Promise<void> {
  await IOUtils.remove(imagePath(paper, imageId), { ignoreAbsent: true });
}
