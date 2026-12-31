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
  /** The user has removed the mark from the document. The position still says where it was. */
  unmarked?: true;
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

/** How places with a conversation look in the document. */
export type MarkStyle = "highlight" | "box" | "none";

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

/** Something that Claude added to the paper in the user's library. */
export interface SavedItem {
  key: string;
  kind: "note" | "image";
  title: string;
}

export type Block =
  | { type: "text"; text: string }
  | {
      type: "tool";
      id: string;
      name: string;
      detail: string;
      state: "running" | "done" | "failed";
      /** What the tool has saved. */
      item?: SavedItem;
    };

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
  /** Key of the file that was open. Page references in the answer point to it. */
  attachmentKey?: string;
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

/** The Zotero notes that carry a conversation to the user's other devices. */
export interface NoteLink {
  /** Keys of the notes. A long conversation goes on in another one. */
  keys: string[];
  /** Ids of the questions that were written to a note, even if the user removed them there. */
  questions: string[];
  /** The notes are in Zotero's trash, so the conversation is hidden. */
  trashed?: boolean;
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
  /** Missing when the conversation is only on this computer. */
  notes?: NoteLink;
  createdAt: number;
  updatedAt: number;
}

/** A place in a document that a conversation is about. */
export interface Place {
  /** The question that was asked there. */
  messageId: string;
  /** What the user selected. */
  attachment: Attachment;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: number;
  running: boolean;
  /** In the order in which the user asked about them. */
  places: Place[];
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
