// Conversations on disk, one folder per paper:
//
//   claude-reader/papers/<library>-<item key>/
//     conversations/<id>.json
//     images/<id>.png          captured regions and pages
//     text/<attachment>.txt    the only folder Claude can read from here
//
// The plugin keeps its own copy because Claude Code deletes old sessions.

import type { Conversation, PaperRef } from "../../shared/types.ts";
import { dataDir, logError, newId, readJSON, writeJSON } from "../env.ts";

const cache = new Map<string, Promise<Map<string, Conversation>>>();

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

/** All conversations about a paper, newest first. */
export async function listConversations(paper: PaperRef): Promise<Conversation[]> {
  const id = paperId(paper);
  if (!cache.has(id)) cache.set(id, load(paper));
  const conversations = await cache.get(id)!;
  return [...conversations.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveConversation(conversation: Conversation): Promise<void> {
  await listConversations(conversation.paper);
  (await cache.get(paperId(conversation.paper))!).set(conversation.id, conversation);
  await writeJSON(conversationPath(conversation), conversation);
}

/** Deletes the plugin's copy. The session in Claude Code is left alone. */
export async function deleteConversation(conversation: Conversation): Promise<void> {
  (await cache.get(paperId(conversation.paper)))?.delete(conversation.id);
  await IOUtils.remove(conversationPath(conversation), { ignoreAbsent: true });
  for (const id of imagesOf(conversation)) await deleteImage(conversation.paper, id);
}

export async function saveImage(paper: PaperRef, data: Uint8Array): Promise<string> {
  // Loading removes unused images. Let it finish, or it might remove this one.
  await listConversations(paper);
  const id = newId();
  const path = imagePath(paper, id);
  await IOUtils.makeDirectory(PathUtils.parent(path), { ignoreExisting: true, createAncestors: true });
  await IOUtils.write(path, data);
  return id;
}

export async function loadImage(paper: PaperRef, imageId: string): Promise<Uint8Array | null> {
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
