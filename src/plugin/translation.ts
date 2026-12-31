// Translates a passage. Nothing about it is stored.

import { type Run, runOnce } from "./claude/run.ts";
import { buildPassage, translationPrompt } from "./conversations/prompt.ts";
import { readingLanguage } from "./languages.ts";
import { prefs } from "./prefs.ts";

/** About ten pages. More would take minutes and does not fit where the translation is shown. */
const MAX_LENGTH = 30_000;
/** This model and effort are enough for a good translation, and it starts within a second or two. */
export const TRANSLATION_MODEL = "sonnet";
const EFFORT = "low";

/** The language for users who have not chosen one. */
export function defaultLanguage(): string {
  const { systemLocales } = Components.classes["@mozilla.org/intl/ospreferences;1"].getService(
    Components.interfaces.mozIOSPreferences,
  );
  return readingLanguage([Zotero.locale, ...systemLocales]);
}

/** Resolves to the translation. `onText` gets what there is of it so far. */
export async function translate(
  run: Run,
  passage: { title: string; text: string },
  onText: (text: string) => void,
): Promise<string> {
  if (passage.text.length > MAX_LENGTH) throw new Error("This is too long to translate at once. Select less text.");
  const text = await runOnce(run, {
    systemPrompt: translationPrompt(prefs.translationLanguage || defaultLanguage()),
    content: buildPassage(passage),
    model: prefs.translationModel || TRANSLATION_MODEL,
    effort: EFFORT,
    onText,
  });
  return text.trim();
}
