// Keys for search services. The services work without them, but answer more often with one.

import { loadSecret, removeSecret, saveSecret } from "../secrets.ts";

export type KeyedService = "OpenAlex" | "Semantic Scholar";

const NAMES: Record<KeyedService, string> = {
  OpenAlex: "openalex-api-key",
  "Semantic Scholar": "semantic-scholar-api-key",
};

/** Empty if the user has none. */
export const loadServiceKey = (service: KeyedService): string => loadSecret(NAMES[service]) ?? "";

export async function saveServiceKey(service: KeyedService, key: string): Promise<void> {
  if (key) await saveSecret(NAMES[service], key);
  else removeSecret(NAMES[service]);
}
