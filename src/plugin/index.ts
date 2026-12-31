// Entry point. bootstrap.js calls startup() and shutdown().

import { loadLedger } from "./billing/ledger.ts";
import { stopToolServer } from "./claude/mcp-server.ts";
import { loadModels } from "./claude/models.ts";
import { killAll } from "./claude/process.ts";
import { stopAll } from "./conversations/service.ts";
import { log, logError } from "./env.ts";
import { startSync, stopSync } from "./notes/sync.ts";
import { closeLibraryWindows } from "./institution/window.ts";
import { startShelf, stopShelf } from "./papers/shelf.ts";
import { registerReaderHooks, removeReaderElements } from "./reader/hooks.ts";
import { registerMenus } from "./ui/menus.ts";
import { registerNoteLinks, removeNoteLinks } from "./ui/note-links.ts";
import { addPanel, removePanel, removePanels } from "./ui/panel.ts";
import { initSettings, registerSettings } from "./ui/settings.ts";
import { guardUpdates, stopGuardingUpdates } from "./updates.ts";

export async function startup({ version, rootURI }: { version: string; rootURI: string }): Promise<void> {
  await Zotero.initializationPromise;
  for (const window of Zotero.getMainWindows()) addPanel(window);
  registerReaderHooks();
  registerNoteLinks();
  registerMenus();
  startShelf();
  await registerSettings(rootURI);
  loadLedger().catch(logError);
  loadModels().catch(logError);
  startSync();
  guardUpdates();
  // settings.xhtml has no other way to reach the plugin.
  Zotero.ClaudeReader = { initSettings };
  log(`Version ${version} started`);
}

export function shutdown(): void {
  stopGuardingUpdates();
  stopAll();
  killAll();
  stopToolServer();
  stopSync();
  stopShelf();
  closeLibraryWindows();
  removeReaderElements();
  removeNoteLinks();
  removePanels();
  delete Zotero.ClaudeReader;
}

export { addPanel as addToWindow, removePanel as removeFromWindow };
