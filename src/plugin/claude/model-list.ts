// Reads which models there are from Claude Code's replies to two requests.

import { type ModelList, type ModelOption, SHORT_NAMES } from "../../shared/models.ts";

/**
 * Claude's Agent SDK sends the first one whenever it starts. The second one is not
 * documented. It says which model answers if none is chosen, and that can come from
 * the user's own Claude Code settings. Without it, the plugin takes the default of
 * the account, which is in the first reply.
 */
export const MODEL_REQUESTS = [{ subtype: "initialize" }, { subtype: "get_settings" }];

/** Returns null if there are no models. The replies also say who is signed in, so nothing else is taken from them. */
export function readModelList(capabilities: any, settings: any): ModelList | null {
  const models: any[] = Array.isArray(capabilities?.models) ? capabilities.models : [];
  const all = models
    .filter(({ value, resolvedModel }) => typeof value === "string" && typeof resolvedModel === "string")
    .map(({ value, resolvedModel, description, overflow }): ModelOption => ({
      value,
      id: resolvedModel,
      description: String(description ?? ""),
      isOlder: overflow === true,
    }));
  const options = all.filter(({ value }) => value !== "default").sort((a, b) => rank(a) - rank(b));
  if (!options.length) return null;
  return {
    version: String(capabilities.claude_code_version ?? ""),
    defaultId: String(settings?.applied?.model || all.find(({ value }) => value === "default")?.id || ""),
    options,
  };
}

/** Keeps the versions of a model together. Claude Code has the newest of them first. */
function rank({ value }: ModelOption): number {
  const index = SHORT_NAMES.findIndex((name) => value.includes(name));
  return index < 0 ? SHORT_NAMES.length : index;
}
