import type { QuickPrompt } from "./types.ts";

export const DEFAULT_QUICK_PROMPTS = [
  "Explain | Explain this. Define the notation and terms it relies on.",
  "Step by step | Derive or work through this step by step, and say which assumptions each step needs.",
  "Why it matters | What role does this play in the paper's argument?",
].join("\n");

/** Parses one "Label | Prompt" per line. A line without "|" is used as both. */
export function parseQuickPrompts(text: string): QuickPrompt[] {
  return (text.trim() || DEFAULT_QUICK_PROMPTS)
    .split("\n")
    .map((line) => {
      const separator = line.indexOf("|");
      if (separator < 0) return { label: line.trim(), prompt: line.trim() };
      return { label: line.slice(0, separator).trim(), prompt: line.slice(separator + 1).trim() };
    })
    .filter(({ label, prompt }) => label && prompt);
}
