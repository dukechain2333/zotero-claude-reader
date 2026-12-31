import type { Approvals, BillingMode, ContextMode, MarkStyle, QuickPrompt } from "../shared/types.ts";
import { parseQuickPrompts } from "../shared/quick-prompts.ts";

const PREFIX = "extensions.claude-reader.";
const PANELS = { paper: "panel.open", library: "panel.libraryOpen" };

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
  /** Whether Claude can read and manage the library. Without it, Claude only knows the open document. */
  get libraryTools(): boolean {
    return get("libraryTools", true);
  },
  /** When the user is asked before Claude changes the library. */
  get approvals(): Approvals {
    return get("approvals", "changes") as Approvals;
  },
  /** Whether Claude can look for papers that are not in the library. Without access to the library, it cannot. */
  get findPapers(): boolean {
    return prefs.libraryTools && get("papers", true);
  },
  /** How the user gets to the articles that their library has paid for, see institution/address.ts. */
  get libraryAddress(): string {
    return get("institution.address", "").trim();
  },
  setLibraryAddress(address: string): void {
    set("institution.address", address);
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
  /** Whether the chat is open next to documents, or next to the library. */
  isPanelOpen(about: "paper" | "library"): boolean {
    return get(PANELS[about], false);
  },
  setPanelOpen(about: "paper" | "library", open: boolean): void {
    set(PANELS[about], open);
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
