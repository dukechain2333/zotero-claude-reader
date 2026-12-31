// What the model menus show. A name such as "opus" stands for another model after
// some updates of Claude Code, so the menus say which version it is now.

import { capitalize, modelName } from "./format.ts";

/** A model that Claude Code offers. */
export interface ModelOption {
  /** A short name for the newest version, such as "opus", or the full name of an older one. */
  value: string;
  /** The full name, such as "claude-opus-5-6". Empty if it is not known. */
  id: string;
  /** What Claude Code recommends it for. */
  description: string;
  isOlder: boolean;
}

/** What Claude Code offers to the account that pays. */
export interface ModelList {
  /** The version of Claude Code. */
  version: string;
  /** The full name of the model that answers if the user has not chosen one. Empty if it is not known. */
  defaultId: string;
  options: ModelOption[];
}

/** From the most capable model to the fastest. */
export const SHORT_NAMES = ["fable", "opus", "sonnet", "haiku"];

const DEFAULT = "Default model";

/** For example "Opus 5.6", or just "Opus" without the list. An empty name is the default. */
export function modelLabel(model: string, list: ModelList | null): string {
  const id = model ? list?.options.find(({ value }) => value === model)?.id : list?.defaultId;
  if (id) return modelName(id);
  if (!model) return DEFAULT;
  return SHORT_NAMES.includes(model) ? capitalize(model) : modelName(model);
}

/** The menu entry for not choosing a model. `model` is what the plugin uses then. */
export function defaultLabel(model: string, list: ModelList | null): string {
  const label = modelLabel(model, list);
  return label === DEFAULT ? label : `Default (${label})`;
}

/** The other entries. The chosen model is always one of them, even if Claude Code does not offer it any more. */
export function modelOptions(chosen: string, list: ModelList | null): ModelOption[] {
  const options =
    list?.options ?? SHORT_NAMES.map((value) => ({ value, id: "", description: "", isOlder: false }));
  if (!chosen || options.some(({ value }) => value === chosen)) return options;
  return [...options, { value: chosen, id: chosen, description: "", isOlder: true }];
}
