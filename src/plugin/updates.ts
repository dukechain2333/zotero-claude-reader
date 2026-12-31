// Zotero looks for new versions of its plugins once a day and installs them
// right away. This makes an update wait instead of stopping an answer or losing
// a question that is not sent yet.

import { isClaudeRunning } from "./claude/process.ts";
import { isAnswering } from "./conversations/service.ts";
import { log, PLUGIN_ID } from "./env.ts";
import { libraryControllers } from "./ui/library-controller.ts";
import { readerControllers } from "./ui/reader-controller.ts";

/** Whether there is a question that was started but not sent. */
const hasUnsentQuestion = () => [...readerControllers(), ...libraryControllers()].some(({ hasDraft }) => hasDraft);

const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");

const installListener = {
  /** Returning false cancels the installation. Zotero tries again the next day. */
  onInstallStarted(install: any): boolean {
    if (install.addon.id !== PLUGIN_ID) return true;
    // Whoever installs a file or clicks "Check for Updates" wants the new version now.
    if (install.sourceURI.schemeIs("file") || install.isUserRequestedUpdate) return true;
    if (!isAnswering() && !isClaudeRunning() && !hasUnsentQuestion()) return true;
    log(`Version ${install.version} has to wait, because the plugin is in use`);
    return false;
  },
};

export function guardUpdates(): void {
  AddonManager.addInstallListener(installListener);
}

export function stopGuardingUpdates(): void {
  AddonManager.removeInstallListener(installListener);
}
