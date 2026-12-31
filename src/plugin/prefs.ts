import type { BillingMode, ContextMode, MarkStyle, QuickPrompt } from "../shared/types.ts";
import { parseQuickPrompts } from "../shared/quick-prompts.ts";

const PREFIX = "extensions.claude-reader.";

function get<T extends string | number | boolean>(name: string, fallback: T): T {
  const value = Zotero.Prefs.get(PREFIX + name, true);
  return (value === undefined || value === "" ? fallback : value) as T;
}

function set(name: string, value: string | number | boolean): void {
  Zotero.Prefs.set(PREFIX + name, value, true);
}

export const prefs = {
  get executable(): string {
    return get("executable", "");
  },
  get billingMode(): BillingMode {
    return get("billing.mode", "api-first") as BillingMode;
  },
  get monthlyBudgetUSD(): number {
    return Math.max(0, get("billing.monthlyBudget", 100));
  },
  get budgetResetDay(): number {
    return Math.min(31, Math.max(1, get("billing.resetDay", 1)));
  },
  /** Empty means Claude Code's default. */
  get model(): string {
    return get("model", "");
  },
  get effort(): string {
    return get("effort", "");
  },
  get contextMode(): ContextMode {
    return get("context", "full") as ContextMode;
  },
  get webAccess(): boolean {
    return get("webAccess", false);
  },
  get customizations(): boolean {
    return get("customizations", false);
  },
  /** Whether Claude can read the user's notes on a paper and add notes and pictures to it. */
  get libraryTools(): boolean {
    return get("libraryTools", true);
  },
  /** Folder for new conversations. Empty means "No folder". */
  get defaultFolder(): string {
    return get("defaultFolder", "");
  },
  setDefaultFolder(path: string): void {
    set("defaultFolder", path);
  },
  get instructions(): string {
    return get("instructions", "");
  },
  get quickPrompts(): QuickPrompt[] {
    return parseQuickPrompts(get("quickPrompts", ""));
  },
  /** Folders the user agreed to use with Claude, most recent first. */
  get trustedFolders(): string[] {
    try {
      const value: unknown = JSON.parse(get("trustedFolders", "[]"));
      return Array.isArray(value) ? value.filter((path) => typeof path === "string") : [];
    } catch {
      return [];
    }
  },
  trustFolder(path: string): void {
    const folders = [path, ...prefs.trustedFolders.filter((other) => other !== path)];
    set("trustedFolders", JSON.stringify(folders.slice(0, 20)));
  },
  /** Name of the language that passages are translated into. Empty means the user's own. */
  get translationLanguage(): string {
    return get("translation.language", "").trim();
  },
  /** Empty means the plugin's default. */
  get translationModel(): string {
    return get("translation.model", "").trim();
  },
  get markStyle(): MarkStyle {
    return get("marks", "highlight") as MarkStyle;
  },
  setMarkStyle(style: MarkStyle): void {
    set("marks", style);
  },
  /** Whether conversations are kept as Zotero notes, which Zotero syncs. */
  get keepNotes(): boolean {
    return get("notes", true);
  },
  get keepGroupNotes(): boolean {
    return get("notes.groups", false);
  },
  /** Conversations that did not change since then are in their notes. */
  get notesCheckedAt(): number {
    return get("notes.checkedAt", 0) * 1000;
  },
  setNotesCheckedAt(time: number): void {
    // Preferences cannot hold milliseconds.
    set("notes.checkedAt", Math.floor(time / 1000));
  },
  /** Whether the chat is open next to the document. */
  get panelOpen(): boolean {
    return get("panel.open", false);
  },
  setPanelOpen(open: boolean): void {
    set("panel.open", open);
  },
  get panelWidth(): number {
    return get("panel.width", 400);
  },
  setPanelWidth(width: number): void {
    set("panel.width", Math.round(width));
  },
  /** Calls the listener when any of the plugin's settings change. */
  observe(listener: () => void): () => void {
    const branch = Services.prefs.getBranch(PREFIX);
    const observer = { observe: listener };
    branch.addObserver("", observer);
    return () => branch.removeObserver("", observer);
  },
};
