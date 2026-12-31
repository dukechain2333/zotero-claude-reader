// The user's Anthropic API key.

import { loadSecret, removeSecret, saveSecret } from "../secrets.ts";

const NAME = "anthropic-api-key";

let isSaved: boolean | null = null;

export function loadApiKey(): string | null {
  const key = loadSecret(NAME);
  isSaved = key !== null;
  return key;
}

/** Cheap enough to ask on every redraw of the chat. */
export function hasApiKey(): boolean {
  return isSaved ?? loadApiKey() !== null;
}

export async function saveApiKey(key: string): Promise<void> {
  await saveSecret(NAME, key);
  isSaved = true;
}

export function removeApiKey(): void {
  removeSecret(NAME);
  isSaved = false;
}
