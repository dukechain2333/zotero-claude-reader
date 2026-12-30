// Sends questions to Claude Code and keeps conversations up to date.

import type {
  AssistantMessage,
  Attachment,
  Conversation,
  Credential,
  Location,
  SentContext,
  TurnError,
  UsageSnapshot,
  UserMessage,
} from "../../shared/types.ts";
import { hasApiKey, loadApiKey } from "../billing/api-key.ts";
import { apiSpentUSD, loadLedger, recordApiSpending } from "../billing/ledger.ts";
import { planCredentials, shouldSwitch } from "../billing/policy.ts";
import { buildTurnArgs } from "../claude/args.ts";
import type { PlanLimits, TurnReducer, TurnResult } from "../claude/events.ts";
import { findInstall, type Install, InstallError } from "../claude/install.ts";
import { moveSession } from "../claude/move.ts";
import { runCommand } from "../claude/process.ts";
import { Turn } from "../claude/turn.ts";
import { errorMessage, logError, newId } from "../env.ts";
import { prefs } from "../prefs.ts";
import { createScratchDir, ensureDir, isFolder } from "./locations.ts";
import {
  buildContent,
  buildReplay,
  buildSystemPrompt,
  type DocumentText,
  makeTitle,
  selectContext,
} from "./prompt.ts";
import { loadImage, saveConversation, textDir } from "./store.ts";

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

/** A failure that already has a message for the user. */
class ReportedError extends Error {
  readonly error: TurnError;
  constructor(error: TurnError) {
    super(error.message);
    this.error = error;
  }
}

interface ActiveAnswer {
  turn: Turn | null;
  stopped: boolean;
  savedAt: number;
}

const active = new Map<string, ActiveAnswer>();
const listeners = new Set<(conversation: Conversation) => void>();
let planLimits: PlanLimits = {};

export function onConversationChange(listener: (conversation: Conversation) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(conversation: Conversation): void {
  for (const listener of listeners) listener(conversation);
}

export function isRunning(conversationId: string): boolean {
  return active.has(conversationId);
}

export function usage(): UsageSnapshot {
  const { fiveHour, sevenDay } = planLimits;
  return {
    ...(fiveHour || sevenDay ? { plan: { fiveHour, sevenDay } } : {}),
    ...(hasApiKey() ? { api: { spentUSD: apiSpentUSD(), budgetUSD: prefs.monthlyBudgetUSD } } : {}),
  };
}

export function stop(conversationId: string): void {
  const answer = active.get(conversationId);
  if (!answer) return;
  answer.stopped = true;
  answer.turn?.stop();
}

export function stopAll(): void {
  for (const id of active.keys()) stop(id);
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

  const state: ActiveAnswer = { turn: null, stopped: false, savedAt: now };
  active.set(conversation.id, state);
  notify(conversation);

  const update = (changes: Partial<AssistantMessage>) => {
    conversation.messages = conversation.messages.map((message) =>
      message.id === answer.id ? ({ ...message, ...changes } as AssistantMessage) : message,
    );
    notify(conversation);
    if (Date.now() - state.savedAt > SAVE_INTERVAL_MS) {
      state.savedAt = Date.now();
      saveConversation(conversation).catch(logError);
    }
  };

  let outcome: Partial<AssistantMessage>;
  try {
    await saveConversation(conversation);
    outcome = await runWithFallback(conversation, earlier, question, state, update);
  } catch (error) {
    outcome = { state: "failed", error: toTurnError(error) };
  }
  if (state.stopped) outcome = { ...outcome, state: "stopped", error: undefined };
  active.delete(conversation.id);
  conversation.updatedAt = Date.now();
  update({ ...outcome, activity: undefined, finishedAt: Date.now() });
  await saveConversation(conversation);
}

/** Asks the last question again, in place of the answer that failed or was stopped. */
export async function retry(conversation: Conversation, context: ReaderContext): Promise<void> {
  const index = conversation.messages.findLastIndex((message) => message.role === "user");
  const question = conversation.messages[index];
  if (question?.role !== "user" || active.has(conversation.id)) return;
  conversation.messages = conversation.messages.slice(0, index);
  await ask(conversation, { ...context, text: question.text, attachments: question.attachments });
}

async function runWithFallback(
  conversation: Conversation,
  earlier: Conversation["messages"],
  question: Question,
  state: ActiveAnswer,
  update: (changes: Partial<AssistantMessage>) => void,
): Promise<Partial<AssistantMessage>> {
  const [install] = await Promise.all([findInstall(), loadLedger()]);
  const plan = planCredentials(prefs.billingMode, {
    // Look for the key itself. Without one, Claude Code would use the subscription.
    hasApiKey: loadApiKey() !== null,
    spentUSD: apiSpentUSD(),
    budgetUSD: prefs.monthlyBudgetUSD,
    planBlockedUntil: planLimits.blockedUntil,
    now: Date.now(),
  });
  if (!plan.ok) throw new ReportedError(plan.error);

  let notice = plan.notice;
  let order = plan.order;
  let recovered = false;
  while (!state.stopped) {
    const credential = order[0]!;
    update({ credential, notice });
    const { result, reducer } = await runTurn(conversation, earlier, question, install, credential, state, update);
    if (result.ok) return { state: "done" };
    const error = result.error!;
    if (reducer.hasOutput) return { state: "failed", error };

    if (error.kind === "session-missing" && !recovered) {
      // Claude Code deletes old sessions. Start a new one and repeat the history.
      recovered = true;
      conversation.session = null;
      continue;
    }
    const next = order[1];
    if (next && shouldSwitch(credential, error)) {
      order = order.slice(1);
      notice =
        next === "api"
          ? `Billed to your API key. The subscription answered: ${error.message}`
          : `Billed to your subscription. The API key answered: ${error.message}`;
      continue;
    }
    return { state: "failed", error };
  }
  return { state: "stopped" };
}

async function runTurn(
  conversation: Conversation,
  earlier: Conversation["messages"],
  question: Question,
  install: Install,
  credential: Credential,
  state: ActiveAnswer,
  update: (changes: Partial<AssistantMessage>) => void,
): Promise<{ result: TurnResult; reducer: TurnReducer }> {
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
  const context = selectContext(
    document,
    question.attachments,
    question.currentPage,
    prefs.contextMode,
    session.context[document.attachmentKey],
  );
  const content = buildContent({
    documents: context.text ? [{ title: document.title, text: context.text }] : [],
    attachments: question.attachments,
    images: await encodeImages(conversation, question.attachments),
    question: question.text,
    replay: isNew ? buildReplay(earlier) : undefined,
  });

  const apiKey = credential === "api" ? loadApiKey() : null;
  const name = `${question.citation}: ${conversation.title}`;
  const args = buildTurnArgs({
    sessionId: session.id,
    resume: !isNew,
    title: session.name === name ? undefined : name,
    systemPrompt: buildSystemPrompt({
      instructions: prefs.instructions,
      quickPrompts: prefs.quickPrompts,
      interfaceLanguage: interfaceLanguage(),
    }),
    model: conversation.model,
    effort: conversation.effort,
    readableDirs: [textDir(conversation.paper)],
    webAccess: prefs.webAccess,
    customizations: prefs.customizations,
    allowAccountSwitch: session.credential !== undefined && session.credential !== credential,
    maxBudgetUSD:
      credential === "api" ? Math.max(0.01, prefs.monthlyBudgetUSD - apiSpentUSD()) : undefined,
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
      update({ blocks: reducer.visibleBlocks(), activity: reducer.activity, model: reducer.model });
    },
  });
  state.turn = turn;
  if (state.stopped) return { result: { ok: false }, reducer: turn.reducer };
  const result = await turn.run();
  state.turn = null;
  const { reducer } = turn;
  if (reducer.limits) planLimits = reducer.limits;

  if (!session.started || (isNew && !result.ok && !reducer.hasOutput && !state.stopped)) {
    // Nothing useful is in this session, so let the next attempt start afresh.
    conversation.session = null;
  } else {
    session.credential = credential;
    session.name = name;
    const sent: SentContext = context.sent;
    session.context = { ...session.context, [document.attachmentKey]: sent };
  }
  if (result.totalCostUSD !== undefined) {
    const costUSD = Math.max(0, result.totalCostUSD - session.totalCostUSD);
    session.totalCostUSD = result.totalCostUSD;
    if (credential === "api") await recordApiSpending(costUSD);
    update({ costUSD });
  }
  return { result, reducer };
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

async function encodeImages(conversation: Conversation, attachments: Attachment[]): Promise<Map<string, string>> {
  const images = new Map<string, string>();
  for (const attachment of attachments) {
    if (attachment.kind !== "image") continue;
    const data = await loadImage(conversation.paper, attachment.id);
    if (data) images.set(attachment.id, toBase64(data));
  }
  return images;
}

export function toBase64(data: Uint8Array): string {
  let binary = "";
  // In slices, because a call cannot take millions of arguments.
  for (let i = 0; i < data.length; i += 0x8000) {
    binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function interfaceLanguage(): string {
  return new Intl.DisplayNames(["en"], { type: "language" }).of(Zotero.locale) ?? "English";
}

function toTurnError(error: unknown): TurnError {
  if (error instanceof ReportedError) return error.error;
  if (error instanceof InstallError) return { kind: error.kind, message: error.message };
  logError(error);
  return { kind: "unknown", message: errorMessage(error) };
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
  notify(conversation);
  return problem;
}

export async function renameConversation(conversation: Conversation, title: string): Promise<void> {
  conversation.title = title;
  await saveConversation(conversation);
  notify(conversation);
}

/** Opens the conversation in Claude's desktop app. */
export async function openInClaudeApp(conversation: Conversation): Promise<void> {
  const { session } = conversation;
  if (!session?.started) throw new Error("Ask a question first. The conversation is not in Claude Code yet.");
  await prepareWorkingDirectory(conversation, session.cwd);
  const install = await findInstall();
  const { exitCode, stdout, stderr } = await runCommand({
    executable: install.executable,
    extraPath: install.extraPath,
    args: ["--desktop", "--resume", session.id],
    cwd: session.cwd,
    timeoutMs: 30_000,
  });
  if (exitCode !== 0) throw new Error(stderr || stdout.trim() || "Claude Code could not open the desktop app.");
}

/** Command that continues the conversation in a terminal. */
export function resumeCommand(conversation: Conversation): string | null {
  const { session } = conversation;
  if (!session?.started) return null;
  const quoted = Zotero.isWin ? `"${session.cwd}"` : `'${session.cwd.replaceAll("'", "'\\''")}'`;
  return `cd ${quoted} && claude --resume ${session.id}`;
}
