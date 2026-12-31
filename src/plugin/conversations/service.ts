// Sends questions to Claude Code and keeps conversations up to date.

import { toolId } from "../../shared/tool-names.ts";
import type {
  AssistantMessage,
  Attachment,
  Block,
  Conversation,
  Location,
  Message,
  SavedItem,
  UserMessage,
} from "../../shared/types.ts";
import { buildTurnArgs } from "../claude/args.ts";
import { openInDesktopApp } from "../claude/desktop.ts";
import { findInstall } from "../claude/install.ts";
import { offerTools, type ToolOffer } from "../claude/mcp-server.ts";
import { modelFor, modelList, refreshModels } from "../claude/models.ts";
import { moveSession } from "../claude/move.ts";
import { type Account, type Attempt, ReportedError, Run, toTurnError, withAccount } from "../claude/run.ts";
import { Turn } from "../claude/turn.ts";
import { errorMessage, logError, newId } from "../env.ts";
import { type EncodedImage, encodeImage } from "../images.ts";
import { languageName } from "../languages.ts";
import { removeFrom, renameNotes, saveToNote } from "../notes/sync.ts";
import { prefs } from "../prefs.ts";
import { createScratchDir, ensureDir, isFolder } from "./locations.ts";
import { paperTools } from "./paper-tools.ts";
import {
  buildContent,
  buildReplay,
  buildSystemPrompt,
  type DocumentText,
  makeTitle,
  recentImages,
  selectContext,
} from "./prompt.ts";
import { loadImage, notifyChange, saveConversation, textDir } from "./store.ts";

/** Save a running answer this often, so a crash loses little. */
const SAVE_INTERVAL_MS = 5000;

/** What the reader shows at the moment a question is asked. */
export interface ReaderContext {
  /** Loads the text of the open document. */
  loadDocument(): Promise<DocumentText>;
  /** Page the user is looking at. Used when nothing is selected. */
  currentPage?: number;
  /** For example "Stein 1956". Goes in front of the session name in Claude Code. */
  citation: string;
}

export interface Question extends ReaderContext {
  text: string;
  attachments: Attachment[];
}

const active = new Map<string, Run>();

export function isRunning(conversationId: string): boolean {
  return active.has(conversationId);
}

/** Whether any question is being answered, from the moment it was sent. */
export function isAnswering(): boolean {
  return active.size > 0;
}

export function stop(conversationId: string): void {
  active.get(conversationId)?.stop();
}

export function stopAll(): void {
  for (const run of active.values()) run.stop();
}

/** Asks a question. Resolves when the answer is complete, stopped or failed. */
export async function ask(conversation: Conversation, question: Question): Promise<void> {
  if (active.has(conversation.id)) return;
  const earlier = conversation.messages;
  const now = Date.now();
  const user: UserMessage = {
    id: newId(),
    role: "user",
    text: question.text.trim(),
    attachments: question.attachments,
    createdAt: now,
  };
  const answer: AssistantMessage = {
    id: newId(),
    role: "assistant",
    blocks: [],
    state: "running",
    activity: "Reading the paper…",
    createdAt: now,
  };
  conversation.messages = [...earlier, user, answer];
  conversation.title ||= makeTitle(user.text, user.attachments, prefs.quickPrompts);
  conversation.updatedAt = now;

  const run = new Run();
  active.set(conversation.id, run);
  notifyChange(conversation.paper);

  let savedAt = now;
  const update = (changes: Partial<AssistantMessage>) => {
    conversation.messages = conversation.messages.map((message) =>
      message.id === answer.id ? ({ ...message, ...changes } as AssistantMessage) : message,
    );
    notifyChange(conversation.paper);
    if (Date.now() - savedAt > SAVE_INTERVAL_MS) {
      savedAt = Date.now();
      saveConversation(conversation).catch(logError);
    }
  };

  let outcome: Partial<AssistantMessage> = { state: "done" };
  try {
    await saveConversation(conversation);
    await withAccount(run, async (account) => {
      update({ credential: account.credential, notice: account.notice });
      const turn = () => runTurn(conversation, earlier, question, account, run, update);
      const attempt = await turn();
      if (attempt.result.error?.kind !== "session-missing" || attempt.reducer.hasOutput) return attempt;
      // Claude Code deletes old sessions. Start a new one and repeat the history.
      conversation.session = null;
      return turn();
    });
  } catch (error) {
    outcome = { state: "failed", error: toTurnError(error) };
  }
  if (run.stopped) outcome = { state: "stopped" };
  active.delete(conversation.id);
  conversation.updatedAt = Date.now();
  update({ ...outcome, activity: undefined, finishedAt: Date.now() });
  await saveConversation(conversation);
  try {
    await saveToNote(conversation);
  } catch (error) {
    logError(error);
    update({ notice: `This answer is not in the Zotero note: ${errorMessage(error)}` });
    await saveConversation(conversation);
  }
}

/** Asks the last question again, in place of the answer that failed or was stopped. */
export async function retry(conversation: Conversation, context: ReaderContext): Promise<void> {
  const index = conversation.messages.findLastIndex((message) => message.role === "user");
  const question = conversation.messages[index];
  if (question?.role !== "user" || active.has(conversation.id)) return;
  conversation.messages = conversation.messages.slice(0, index);
  await ask(conversation, { ...context, text: question.text, attachments: question.attachments });
}

async function runTurn(
  conversation: Conversation,
  earlier: Conversation["messages"],
  question: Question,
  { install, credential, apiKey, maxBudgetUSD }: Account,
  run: Run,
  update: (changes: Partial<AssistantMessage>) => void,
): Promise<Attempt> {
  const session = (conversation.session ??= {
    id: newId(),
    cwd: await workingDirectory(conversation),
    started: false,
    totalCostUSD: 0,
    context: {},
  });
  const isNew = !session.started;
  await prepareWorkingDirectory(conversation, session.cwd);

  const document = await question.loadDocument();
  update({ attachmentKey: document.attachmentKey });
  const context = selectContext(
    document,
    question.attachments,
    question.currentPage,
    prefs.contextMode,
    session.context[document.attachmentKey],
  );
  const earlierImages = isNew ? recentImages(earlier) : [];
  const images = await encodeImages(conversation, [...earlierImages, ...question.attachments]);
  const content = buildContent({
    documents: context.text ? [{ title: document.title, text: context.text }] : [],
    attachments: question.attachments,
    images,
    question: question.text,
    replay: isNew ? buildReplay(earlier, images) : [],
  });

  const saved = new Map<string, SavedItem>();
  const offer = await offerPaperTools(conversation, document.attachmentKey, saved);
  const name = `${question.citation}: ${conversation.title}`;
  const args = buildTurnArgs({
    sessionId: session.id,
    resume: !isNew,
    title: session.name === name ? undefined : name,
    systemPrompt: buildSystemPrompt({
      instructions: prefs.instructions,
      quickPrompts: prefs.quickPrompts,
      interfaceLanguage: languageName(Zotero.locale),
      tools: offer?.names ?? [],
    }),
    model: await modelFor(conversation.model),
    effort: conversation.effort,
    readableDirs: [textDir(conversation.paper)],
    webAccess: prefs.webAccess,
    ...(offer ? { ownTools: { configPath: offer.configPath, names: offer.names.map(toolId) } } : {}),
    customizations: prefs.customizations,
    allowAccountSwitch: session.credential !== undefined && session.credential !== credential,
    maxBudgetUSD,
  });

  const turn = new Turn({
    install,
    args,
    cwd: session.cwd,
    credential,
    apiKey,
    content,
    onUpdate: (reducer) => {
      if (reducer.model) session.started = true;
      update({
        blocks: withSavedItems(reducer.visibleBlocks(), saved),
        activity: reducer.activity,
        model: reducer.model,
      });
    },
  });
  const { reducer } = turn;
  const result = await run.start(turn).finally(() => offer?.end());
  // Claude Code also updates itself while Zotero is open, and can have new models then.
  if (reducer.version && reducer.version !== modelList()?.version) refreshModels(true);

  if (!session.started || (isNew && !result.ok && !reducer.hasOutput && !run.stopped)) {
    // Nothing useful is in this session, so let the next attempt start afresh.
    conversation.session = null;
  } else {
    session.credential = credential;
    session.name = name;
    session.context = { ...session.context, [document.attachmentKey]: context.sent };
  }
  if (result.totalCostUSD === undefined) return { result, reducer };
  const costUSD = Math.max(0, result.totalCostUSD - session.totalCostUSD);
  session.totalCostUSD = result.totalCostUSD;
  update({ costUSD });
  return { result, reducer, costUSD };
}

/** Claude can answer without the tools, so a problem with them is only logged. */
async function offerPaperTools(
  conversation: Conversation,
  attachmentKey: string,
  saved: Map<string, SavedItem>,
): Promise<ToolOffer | null> {
  try {
    const tools = await paperTools(conversation, attachmentKey, (useId, item) => saved.set(useId, item));
    return tools.length ? await offerTools(tools) : null;
  } catch (error) {
    logError(error);
    return null;
  }
}

/** Adds what the tools have saved to the steps in which Claude used them. */
function withSavedItems(blocks: Block[], saved: Map<string, SavedItem>): Block[] {
  if (!saved.size) return blocks;
  return blocks.map((block) => {
    const item = block.type === "tool" ? saved.get(block.id) : undefined;
    return item ? { ...block, item } : block;
  });
}

async function workingDirectory(conversation: Conversation): Promise<string> {
  return conversation.location.type === "folder"
    ? conversation.location.path
    : createScratchDir(conversation.id);
}

async function prepareWorkingDirectory(conversation: Conversation, cwd: string): Promise<void> {
  if (conversation.location.type === "none") {
    await ensureDir(cwd);
  } else if (!(await isFolder(cwd))) {
    throw new ReportedError({
      kind: "folder-missing",
      message: `The folder ${cwd} does not exist any more. Move the conversation to another folder to go on.`,
    });
  }
}

async function encodeImages(
  conversation: Conversation,
  attachments: Attachment[],
): Promise<Map<string, EncodedImage>> {
  const images = new Map<string, EncodedImage>();
  for (const attachment of attachments) {
    if (attachment.kind !== "image") continue;
    const data = await loadImage(conversation.paper, attachment.id);
    if (data) images.set(attachment.id, encodeImage(data));
  }
  return images;
}

/**
 * Moves a conversation to a folder, or back to "No folder".
 *
 * The caller must have asked the user whether they trust the folder.
 * Returns a message for the user if the session itself could not be moved.
 */
export async function moveConversation(conversation: Conversation, location: Location): Promise<string | null> {
  if (active.has(conversation.id)) return "Wait for the answer to finish before moving the conversation.";
  const { session } = conversation;
  let problem: string | null = null;
  if (session?.started) {
    try {
      const target = location.type === "folder" ? location.path : await createScratchDir(conversation.id);
      const cwd = await moveSession(await findInstall(), session.id, target);
      conversation.session = { ...session, cwd };
    } catch (error) {
      logError(error);
      conversation.session = null;
      problem =
        `Claude Code could not move the existing session: ${errorMessage(error)} ` +
        "Your next question starts a new session in the new place, with this conversation repeated to Claude.";
    }
  } else {
    conversation.session = null;
  }
  conversation.location = location;
  await saveConversation(conversation);
  notifyChange(conversation.paper);
  return problem;
}

export async function renameConversation(conversation: Conversation, title: string): Promise<void> {
  conversation.title = title;
  await saveConversation(conversation);
  notifyChange(conversation.paper);
  await renameNotes(conversation);
}

/** Deletes some of the questions with their answers. Claude still remembers them if the conversation goes on. */
export async function deleteQuestions(conversation: Conversation, ids: string[]): Promise<void> {
  const titleOf = (messages: Message[]) => {
    const first = messages.find((message) => message.role === "user");
    return first && makeTitle(first.text, first.attachments, prefs.quickPrompts);
  };
  const before = titleOf(conversation.messages);
  await removeFrom(conversation, { questions: ids, marks: [] });
  // The title was about the first question, unless the user has chosen another one.
  const title = titleOf(conversation.messages);
  if (title && title !== before && conversation.title === before) await renameConversation(conversation, title);
}

/** Opens the conversation in Claude's desktop app. */
export async function openInClaudeApp(conversation: Conversation): Promise<void> {
  const { session } = conversation;
  if (!session?.started) throw new Error("Ask a question first. The conversation is not in Claude Code yet.");
  await prepareWorkingDirectory(conversation, session.cwd);
  openInDesktopApp(session.id);
}

/** Command that continues the conversation in a terminal. */
export function resumeCommand(conversation: Conversation): string | null {
  const { session } = conversation;
  if (!session?.started) return null;
  const quoted = Zotero.isWin ? `"${session.cwd}"` : `'${session.cwd.replaceAll("'", "'\\''")}'`;
  return `cd ${quoted} && claude --resume ${session.id}`;
}
