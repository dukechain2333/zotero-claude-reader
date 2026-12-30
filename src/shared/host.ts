// The contract between the chat page and the plugin. The chat page only draws
// `ChatState` and calls `ChatActions`; it never touches Zotero or Claude Code.

import type {
  Attachment,
  BillingMode,
  Conversation,
  ConversationSummary,
  Location,
  QuickPrompt,
  TurnError,
  UsageSnapshot,
} from "./types.ts";

export interface ChatState {
  /** Printed page labels by page index. Empty when they match the page numbers. */
  pageLabels: string[];
  canAttachPage: boolean;
  /** Null while composing the first message of a new conversation. */
  conversation: Conversation | null;
  conversations: ConversationSummary[];
  running: boolean;
  draft: { text: string; attachments: Attachment[] };
  /** Where the current or the next new conversation lives. */
  location: Location;
  /** Folders the user already agreed to use, most recent first. */
  recentFolders: string[];
  model: string;
  effort: string;
  billingMode: BillingMode;
  usage: UsageSnapshot;
  quickPrompts: QuickPrompt[];
  /** A problem that is not tied to one message, such as a failed move. */
  problem: TurnError | null;
  /** What a move or another short task is doing, while it blocks the conversation. */
  working: string | null;
}

export interface ChatActions {
  send(text: string): void;
  /** Asks the last question again after its answer failed or was stopped. */
  retry(): void;
  stop(): void;
  setDraftText(text: string): void;
  removeAttachment(id: string): void;
  pasteImage(data: ArrayBuffer): void;
  /** Ends when the user has drawn a box or given up. */
  captureRegion(): Promise<void>;
  attachPage(): void;
  showSource(attachment: Attachment): void;
  goToPage(pageIndex: number): void;
  newConversation(): void;
  openConversation(id: string): void;
  renameConversation(id: string): void;
  deleteConversation(id: string): void;
  setLocation(location: Location): void;
  chooseFolder(): void;
  setModel(model: string): void;
  setEffort(effort: string): void;
  openInClaude(): void;
  copyResumeCommand(): void;
  copyText(text: string): void;
  openLink(url: string): void;
  openSettings(): void;
  dismissProblem(): void;
  loadImage(id: string): Promise<string>;
}

export interface ChatHost {
  getState(): ChatState;
  /** Calls the listener after every change. Returns a function to stop it. */
  subscribe(listener: () => void): () => void;
  actions: ChatActions;
}

/** What the chat page exposes to the plugin. */
export interface ChatPage {
  mount(host: ChatHost): void;
  focusComposer(): void;
}
