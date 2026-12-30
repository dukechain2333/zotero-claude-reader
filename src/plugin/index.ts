// Entry point. bootstrap.js calls startup() and shutdown().

import { loadLedger } from "./billing/ledger.ts";
import { killAll } from "./claude/process.ts";
import { stopAll } from "./conversations/service.ts";
import { log, logError } from "./env.ts";
import { registerReaderHooks, removeReaderElements } from "./reader/hooks.ts";
import { registerSection, unregisterSection } from "./ui/panel.ts";
import { initSettings, registerSettings } from "./ui/settings.ts";

const FTL = "claude-reader.ftl";

export async function startup({ version, rootURI }: { version: string; rootURI: string }): Promise<void> {
  await Zotero.initializationPromise;
  for (const window of Zotero.getMainWindows()) addToWindow(window);
  registerSection();
  registerReaderHooks();
  await registerSettings(rootURI);
  loadLedger().catch(logError);
  // settings.xhtml has no other way to reach the plugin.
  Zotero.ClaudeReader = { initSettings };
  log(`Version ${version} started`);
}

export function shutdown(): void {
  stopAll();
  killAll();
  removeReaderElements();
  unregisterSection();
  for (const window of Zotero.getMainWindows()) removeFromWindow(window);
  delete Zotero.ClaudeReader;
}

export function addToWindow(window: any): void {
  window.MozXULElement.insertFTLIfNeeded(FTL);
}

export function removeFromWindow(window: any): void {
  window.document.querySelector(`[href="${FTL}"]`)?.remove();
}
