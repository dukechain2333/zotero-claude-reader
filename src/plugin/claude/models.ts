// Keeps the list of models up to date. It changes when Claude Code updates itself,
// and depends on the account and on some of the user's settings.

import type { ModelList } from "../../shared/models.ts";
import { hasApiKey } from "../billing/api-key.ts";
import { dataDir, errorMessage, log, logError, readJSON, writeJSON } from "../env.ts";
import { prefs } from "../prefs.ts";
import { buildModelListArgs } from "./args.ts";
import { findInstall } from "./install.ts";
import { MODEL_REQUESTS, readModelList } from "./model-list.ts";
import { sendRequests } from "./process.ts";
import { emptyDir, nextApiKey } from "./run.ts";

const MAX_AGE_MS = 10 * 60_000;
const TIMEOUT_MS = 15_000;

let list: ModelList | null = null;
let asking: Promise<void> | null = null;
let askedAt = 0;
/** The settings that the list is for. */
let askedWith = "";
const listeners = new Set<() => void>();

const path = () => dataDir("models.json");

/** Null as long as Claude Code has not said which models it offers. */
export function modelList(): ModelList | null {
  return list;
}

export function onModelsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setList(next: ModelList | null): void {
  if (JSON.stringify(next) === JSON.stringify(list)) return;
  list = next;
  for (const listener of listeners) listener();
}

/** Starts with the list from last time, because Claude Code needs a moment to answer. */
export async function loadModels(): Promise<void> {
  const saved = await readJSON<ModelList>(path());
  if (!list) setList(saved);
}

/** Asks Claude Code in the background, if the list can be out of date or `force` is set. */
export function refreshModels(force = false): void {
  const settings = JSON.stringify([prefs.executable, prefs.customizations, prefs.billingMode, hasApiKey()]);
  if (!force && settings === askedWith && Date.now() - askedAt < MAX_AGE_MS) return;
  askedWith = settings;
  askedAt = Date.now();
  const request: Promise<void> = askClaudeCode().then(
    (answer) => {
      if (asking !== request) return; // The settings have changed since then.
      asking = null;
      setList(answer);
      writeJSON(path(), answer).catch(logError);
    },
    (error) => {
      if (asking !== request) return;
      asking = null;
      askedAt = 0;
      // No version is better than one that may be wrong by now.
      setList(null);
      log(`The versions of the models are not known: ${errorMessage(error)}`);
    },
  );
  asking = request;
}

async function askClaudeCode(): Promise<ModelList> {
  const { executable, extraPath } = await findInstall();
  const [capabilities, settings] = await sendRequests(
    {
      executable,
      extraPath,
      args: buildModelListArgs(prefs.customizations),
      cwd: await emptyDir(),
      apiKey: await nextApiKey(),
    },
    MODEL_REQUESTS,
    TIMEOUT_MS,
  );
  const answer = readModelList(capabilities?.response, settings?.response);
  if (!answer) throw new Error(capabilities?.error ?? "Claude Code has not named any.");
  return answer;
}

/**
 * The model to ask Claude Code for. It gets a name even if the user has not chosen
 * one, because a session that is resumed goes on with its last model otherwise.
 */
export async function modelFor(choice: string): Promise<string> {
  if (choice) return choice;
  if (!list) await asking;
  return list?.defaultId ?? "";
}
