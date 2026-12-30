// Finds out which language the user would like to read in.

/** Languages with written forms that differ too much to leave the choice to Claude. */
const VARIANTS: Record<string, "script" | "region"> = { zh: "script", pt: "region" };

/** English name of a language, such as "Simplified Chinese" for "zh-CN" or "zh-Hans-US". */
export function languageName(tag: string): string {
  try {
    const locale = new Intl.Locale(tag).maximize();
    const variant = VARIANTS[locale.language];
    const name = variant ? `${locale.language}-${locale[variant]}` : locale.language;
    return new Intl.DisplayNames(["en"], { type: "language" }).of(name) ?? tag;
  } catch {
    // Not a language tag.
    return tag;
  }
}

/** The first language that is not English, because most papers are in English. */
export function readingLanguage(tags: string[]): string {
  return tags.map(languageName).find((name) => name !== "English") ?? "English";
}
