import type { BillingMode, ContextMode, QuickPrompt } from "../shared/types.ts";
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
  /** Calls the listener when any of the plugin's settings change. */
  observe(listener: () => void): () => void {
    const branch = Services.prefs.getBranch(PREFIX);
    const observer = { observe: listener };
    branch.addObserver("", observer);
    return () => branch.removeObserver("", observer);
  },
};
