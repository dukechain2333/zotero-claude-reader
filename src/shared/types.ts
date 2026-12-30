// Data types shared by the plugin (which runs in Zotero's plugin sandbox) and
// the chat page (which runs in its own frame). Everything here is plain JSON.

/**
 * A paper is identified by its top-level Zotero item, so that a PDF and its
 * supplement share the same conversations.
 */
export interface PaperRef {
  libraryID: number;
  key: string;
  title: string;
}

/** Where in a document a selection came from. */
export interface SourceLocation {
  /** Key of the PDF, EPUB or snapshot attachment. */
  attachmentKey: string;
  /** Zero-based page index. PDF only. */
  pageIndex?: number;
  /** Page number as Zotero shows it, which can differ from the page index. */
  pageLabel?: string;
  /** Zotero reader position. Handed back to `reader.navigate()` untouched. */
  position?: unknown;
}

export interface TextAttachment {
  id: string;
  kind: "text";
  text: string;
  /** The user's own comment, when the text comes from an annotation. */
  comment?: string;
  source: SourceLocation;
}

export interface ImageAttachment {
  id: string;
  kind: "image";
  origin: "region" | "page" | "annotation" | "pasted";
  width: number;
  height: number;
  source?: SourceLocation;
}

export type Attachment = TextAttachment | ImageAttachment;

/** Which account pays for a turn. */
export type Credential = "subscription" | "api";

export type BillingMode = "subscription" | "api" | "api-first" | "subscription-first";

export type ContextMode = "full" | "nearby" | "selection";

export type ErrorKind =
  | "not-installed"
  | "outdated"
  | "signed-out"
  | "invalid-key"
  | "no-key"
  | "budget"
  | "billing"
  | "rate-limit"
  | "model"
  | "session-missing"
  | "folder-missing"
  | "busy"
  | "unknown";

export interface TurnError {
  kind: ErrorKind;
  message: string;
}

export type Block =
  | { type: "text"; text: string }
  | { type: "tool"; id: string; name: string; detail: string; state: "running" | "done" | "failed" };

export interface UserMessage {
  id: string;
  role: "user";
  text: string;
  attachments: Attachment[];
  createdAt: number;
}

export interface AssistantMessage {
  id: string;
  role: "assistant";
  blocks: Block[];
  state: "running" | "done" | "stopped" | "failed";
  /** What Claude is doing right now, while the turn runs. */
  activity?: string;
  /** Something the user should know about how the turn was run. */
  notice?: string;
  error?: TurnError;
  model?: string;
  credential?: Credential;
  /** List-price estimate reported by Claude Code. Only billed in API mode. */
  costUSD?: number;
  createdAt: number;
  finishedAt?: number;
}

export type Message = UserMessage | AssistantMessage;

/** Where a conversation lives in Claude Code. */
export type Location = { type: "none" } | { type: "folder"; path: string };

/** What Claude has already been given about one attachment in this session. */
export interface SentContext {
  full: boolean;
  pages: number[];
}

/** The Claude Code session behind a conversation. */
export interface Session {
  id: string;
  cwd: string;
  /** False until Claude Code has written the first turn to disk. */
  started: boolean;
  /** Session name that Claude Code knows. */
  name?: string;
  credential?: Credential;
  /** Claude Code reports the running total for the session, not the turn. */
  totalCostUSD: number;
  /** Keyed by attachment key. */
  context: Record<string, SentContext>;
}

export interface Conversation {
  schema: 1;
  id: string;
  paper: PaperRef;
  title: string;
  location: Location;
  session: Session | null;
  model: string;
  effort: string;
  messages: Message[];
  createdAt: number;
  updatedAt: number;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: number;
  running: boolean;
}

export interface UsageWindow {
  /** Share of the limit that is used, from 0 to 1. */
  utilization: number;
  resetsAt: number;
}

export interface UsageSnapshot {
  /** Known after the first answer that was billed to the subscription. */
  plan?: { fiveHour?: UsageWindow; sevenDay?: UsageWindow };
  /** Missing when no API key is saved. */
  api?: { spentUSD: number; budgetUSD: number };
}

export interface QuickPrompt {
  label: string;
  prompt: string;
}
