// The contract between the chat page and the plugin. The chat page only draws
// `ChatState` and calls `ChatActions`; it never touches Zotero or Claude Code.

import type { ModelList } from "./models.ts";
import type {
  Attachment,
  BillingMode,
  Conversation,
  ConversationSummary,
  Location,
  MarkStyle,
  QuickPrompt,
  SavedItem,
  TurnError,
  UsageSnapshot,
} from "./types.ts";

export interface ChatState {
  /** The file that is open. */
  attachmentKey: string;
  /** Printed page labels by page index. Empty when they match the page numbers. */
  pageLabels: string[];
  canAttachPage: boolean;
  /** Null while composing the first message of a new conversation. */
  conversation: Conversation | null;
  conversations: ConversationSummary[];
  /** The conversation that was open until a selection started a new one. */
  previous: { id: string; title: string } | null;
  running: boolean;
  draft: { text: string; attachments: Attachment[] };
  /** Where the current or the next new conversation lives. */
  location: Location;
  /** Folders the user already agreed to use, most recent first. */
  recentFolders: string[];
  /** Empty for the default, like the effort. */
  model: string;
  effort: string;
  /** Null as long as it is not known which models there are. */
  models: ModelList | null;
  billingMode: BillingMode;
  usage: UsageSnapshot;
  quickPrompts: QuickPrompt[];
  /** How places with a conversation look in the document. */
  markStyle: MarkStyle;
  /** The question to scroll to, after a click on its mark in the document. A new object for each click. */
  target: { messageId: string } | null;
  /** A problem that is not tied to one message, such as a failed move. */
  problem: TurnError | null;
  /** What a move or another short task is doing, while it blocks the conversation. */
  working: string | null;
  canSaveNotes: boolean;
  noteTask: NoteTask | null;
}

/** A note about several conversations, while Claude is working on it and right after. */
export type NoteTask =
  | { state: "reading" | "writing" }
  | {
      state: "saved";
      item: SavedItem;
      /** False if the conversations were too long to use all of them. */
      isComplete: boolean;
    };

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
  /** Goes to the place in the document that a selection came from. */
  showSource(attachment: Attachment): void;
  /** Removes the mark of a selection from the document, after asking what to do with the conversation. */
  removeMark(attachment: Attachment): void;
  /** Goes to a page of the open file, or of another file of the paper. */
  goToPage(pageIndex: number, attachmentKey: string): void;
  newConversation(): void;
  /** Shows a conversation, and scrolls to one of its questions if that is given. */
  openConversation(id: string, messageId?: string): void;
  renameConversation(id: string): void;
  deleteConversation(id: string): void;
  setLocation(location: Location): void;
  chooseFolder(): void;
  /** Asks Claude Code if there are other models by now. */
  refreshModels(): void;
  setModel(model: string): void;
  setEffort(effort: string): void;
  setMarkStyle(style: MarkStyle): void;
  openInClaude(): void;
  copyResumeCommand(): void;
  /** Lets Claude turn conversations into one note. `wish` is what the user wants it to be like. */
  saveAsNote(conversationIds: string[], wish: string): void;
  /** Stops the work on a note, or takes the finished one off the screen. */
  dismissNoteTask(): void;
  /** Opens the Zotero note that holds the conversation. */
  openNote(): void;
  /** Opens a note or a picture that Claude has added to the paper. */
  openItem(key: string): void;
  copyText(text: string): void;
  openLink(url: string): void;
  openSettings(): void;
  dismissProblem(): void;
  /** Takes the id of an image, or the key of a picture in the library. Resolves to "" if it is missing. */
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
  /** Shows a chat in place of the one before. `onClose` adds a close button. */
  mount(host: ChatHost, onClose?: () => void): void;
  focusComposer(): void;
}
