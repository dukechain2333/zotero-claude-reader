// Data types shared by the plugin (which runs in Zotero's plugin sandbox) and
// the chat page (which runs in its own frame). Everything here is plain JSON.

/**
 * A paper is identified by its top-level Zotero item, so that a PDF and its
 * supplement share the same conversations.
 */
export interface PaperRef {
  libraryID: number;
  /** `LIBRARY_KEY` in conversations about the library as a whole. */
  key: string;
  title: string;
}

/** Takes the place of an item's key, which is always in capital letters. */
export const LIBRARY_KEY = "library";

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

/**
 * When the user is asked before Claude changes the library: for everything,
 * only when something that is there now changes, or never.
 */
export type Approvals = "all" | "changes" | "none";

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

/** Something that Claude added to the user's library. */
export interface SavedItem {
  key: string;
  kind: "note" | "image";
  title: string;
  /** Missing when it is under the paper that the conversation is about. */
  place?: { libraryID: number; name: string };
}

/** A paper that Claude shows as a card. */
export interface PaperCard {
  /** For example "doi:10.1000/182", or "item:1/ABCD2345" for an item in the library. */
  id: string;
  title: string;
  /** Authors, year and journal in one line. */
  details: string;
  citations?: number;
  /** There is a PDF that everybody can read. */
  isOpen?: true;
  /** What Claude says about it. */
  remark?: string;
}

/** What is known about the paper on a card at the moment. */
export interface PaperStatus {
  /** The item in the library, if there is one. */
  item?: { libraryID: number; key: string; hasFile: boolean };
  /** What is being done, for example looking for the PDF. */
  activity?: string;
  /** Why something that the user or Claude wanted did not work. */
  problem?: string;
}

/** Something that Claude cannot do without the user. */
export type UserRequest =
  | {
      id: string;
      kind: "change";
      /** For example "Move 3 items to the trash". */
      title: string;
      /** What exactly would change, one line for each thing. */
      details: string[];
      /** Undo in Zotero does not take it back. */
      isFinal?: true;
    }
  | {
      id: string;
      kind: "sign-in";
      /** Where the user has to sign in. */
      host: string;
      /** The paper that Claude wants to get there. */
      paper: string;
    };

export type RequestAnswer = "yes" | "always" | "no";

export type Block =
  | { type: "text"; text: string }
  | {
      type: "tool";
      id: string;
      name: string;
      detail: string;
      /** "declined" if the user did not allow it, and "stopped" if the answer ended before it. */
      state: "running" | "done" | "failed" | "declined" | "stopped";
      /** What the tool has saved. */
      item?: SavedItem;
      /** The papers that the tool has shown or added. */
      papers?: PaperCard[];
    };

export interface UserMessage {
  id: string;
  role: "user";
  text: string;
  attachments: Attachment[];
  /** The items that were selected in the library. */
  selection?: PaperRef[];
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
  /** Claude cannot go on without the user. */
  waiting: boolean;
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
  /** Needs papers that are not in the library, which the user can switch off in the settings. */
  needsSearch?: true;
}
