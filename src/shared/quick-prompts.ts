import type { ChatState } from "./host.ts";
import type { QuickPrompt } from "./types.ts";

export const DEFAULT_QUICK_PROMPTS = [
  "Explain | Explain this. Define the notation and terms it relies on.",
  "Step by step | Derive or work through this step by step, and say which assumptions each step needs.",
  "Why it matters | What role does this play in the paper's argument?",
].join("\n");

/** Questions to start with, when nothing is selected. */
export const PAPER_PROMPTS: QuickPrompt[] = [
  { label: "Summary", prompt: "Summarize this paper: the question, the approach, the main results and the limits." },
  { label: "What is new", prompt: "What does this paper contribute that was not known before, and how does it show that?" },
  {
    label: "Reading plan",
    prompt: "How should I read this paper? Say which parts matter most, what I can skip, and what I need to know first.",
  },
  {
    label: "What to read next",
    prompt: "Which papers should I read after this one? Look at what it builds on and what builds on it. Show me the best ones.",
    needsSearch: true,
  },
];

/** Questions about the library, when no item is selected. */
export const LIBRARY_PROMPTS: QuickPrompt[] = [
  {
    label: "Overview",
    prompt:
      "What is in the library or collection that I have open? Group it by topic, and name the most important items.",
  },
  {
    label: "Check for problems",
    prompt:
      "Look for problems in my library: duplicates, missing details, papers without a PDF, items in no collection, and " +
      "tags that mean the same. Tell me what you find and what you would do. Do not change anything yet.",
  },
  {
    label: "What is missing",
    prompt: "Which important papers on the topic of this collection do I not have yet? Show me the best ones.",
    needsSearch: true,
  },
];

/** Questions about the items that are selected in the library. */
export const SELECTION_PROMPTS: QuickPrompt[] = [
  { label: "Compare", prompt: "Compare these: their questions, methods, results and limits." },
  {
    label: "Similar papers",
    prompt: "Find papers that I do not have yet and that are close to these. Show me the best ones.",
    needsSearch: true,
  },
  {
    label: "Sort in",
    prompt: "Put these in the right collections and give them fitting tags. Use the ones that I already have.",
  },
  {
    label: "Correct details",
    prompt: "Check the details of these against a reliable source, and correct what is wrong or missing.",
    needsSearch: true,
  },
];

type Situation = Pick<ChatState, "about" | "selection" | "canUseLibrary" | "canFindPapers">;

/** The questions to start with that Claude can answer with the access that it has. */
export function firstPrompts({ about, selection, canUseLibrary, canFindPapers }: Situation): QuickPrompt[] {
  if (about === "library" && !canUseLibrary) return [];
  const prompts = about === "paper" ? PAPER_PROMPTS : selection.length ? SELECTION_PROMPTS : LIBRARY_PROMPTS;
  return prompts.filter(({ needsSearch }) => canFindPapers || !needsSearch);
}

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
