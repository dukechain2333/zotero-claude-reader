// What the plugin's own tools have in common.

import type { Conversation, PaperCard, SavedItem } from "../../shared/types.ts";
import type { Change } from "../library/changes.ts";

/** What a step in the answer shows besides the name of the tool. */
export interface ToolReport {
  /** For example what Claude was looking for. */
  detail?: string;
  /** Something that the tool has saved. */
  item?: SavedItem;
  papers?: PaperCard[];
  /** The user did not allow it. */
  state?: "declined";
}

/** Where something new goes unless Claude says otherwise. */
export interface Place {
  libraryID: number;
  /** Key of the collection. Missing for the library itself. */
  collection?: string;
  /** Path of the collection, or the name of the library. */
  name: string;
}

/** The answer in which a tool is used. */
export interface ToolContext {
  conversation: Conversation;
  place: Place;
  isStopped(): boolean;
  /** Adds something to the step that has this id. */
  report(useId: string, report: ToolReport): void;
  /** Throws if the user does not agree. */
  applyChange(change: Change): Promise<void>;
  /**
   * Whether Claude can use a web address without asking the user. Something
   * that it reads could otherwise talk it into sending parts of the library to
   * a stranger, in an address that it puts together for that.
   */
  mayOpen(address: string): boolean;
}

/** Claude Code cuts off longer results unless a tool asks for more. */
export const MAX_RESULT = 120_000;

export function requireText(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`"${name}" is missing.`);
  return value.trim();
}

/** A JSON schema for the input of a tool. */
export const inputOf = (properties: Record<string, object>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
});

export const text = (description: string) => ({ type: "string", description });
export const flag = (description: string) => ({ type: "boolean", description });
export const count = (description: string) => ({ type: "integer", description });
export const oneOf = (values: readonly string[], description: string) => ({
  type: "string",
  enum: values,
  description,
});
export const texts = (description: string) => ({ type: "array", items: { type: "string" }, description });
export const listOf = (properties: Record<string, object>, required: string[], description: string) => ({
  type: "array",
  items: inputOf(properties, required),
  description,
});
