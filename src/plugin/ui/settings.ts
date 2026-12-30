// The plugin's page in Zotero's settings window.

import { hasApiKey, removeApiKey, saveApiKey } from "../billing/api-key.ts";
import { apiSpentUSD, loadLedger } from "../billing/ledger.ts";
import { authStatus, findInstall } from "../claude/install.ts";
import { errorMessage, logError, PLUGIN_ID } from "../env.ts";
import { prefs } from "../prefs.ts";
import { DEFAULT_QUICK_PROMPTS } from "../../shared/quick-prompts.ts";
import { defaultLanguage } from "../translation.ts";
import { chooseFolder, confirmFolder } from "./dialogs.ts";

const PANE_ID = "claude-reader-settings";

export async function registerSettings(rootURI: string): Promise<void> {
  await Zotero.PreferencePanes.register({
    pluginID: PLUGIN_ID,
    id: PANE_ID,
    label: "Claude Reader",
    image: `${rootURI}content/icons/chat-20.svg`,
    src: `${rootURI}content/settings.xhtml`,
    stylesheets: [`${rootURI}content/settings.css`],
  });
}

export function openSettings(): void {
  Zotero.Utilities.Internal.openPreferences(PANE_ID);
}

/** Called from settings.xhtml when the page loads. */
export function initSettings(window: any): void {
  const element = (id: string) => window.document.getElementById(`claude-reader-${id}`);
  const onClick = (id: string, handler: () => Promise<void> | void) =>
    element(id).addEventListener("command", () => {
      Promise.resolve(handler()).catch((error: unknown) => {
        logError(error);
        Services.prompt.alert(window, "Claude Reader", errorMessage(error));
      });
    });

  const showStatus = async () => {
    const status = element("status");
    status.textContent = "Checking…";
    delete status.dataset.state;
    try {
      const install = await findInstall(true);
      const { loggedIn, plan } = await authStatus(install);
      const account = loggedIn
        ? `signed in${plan ? ` with a ${plan[0]!.toUpperCase()}${plan.slice(1)} plan` : ""}`
        : 'not signed in. Run "claude auth login" in a terminal to use your subscription';
      status.textContent = `Claude Code ${install.version}, ${account}. ${install.executable}`;
      status.dataset.state = loggedIn ? "ok" : "problem";
    } catch (error) {
      status.textContent = errorMessage(error);
      status.dataset.state = "problem";
    }
  };

  const showKey = () => {
    const saved = hasApiKey();
    element("key").value = "";
    element("key").placeholder = saved ? "A key is saved" : "sk-ant-…";
    element("key-remove").disabled = !saved;
  };

  const showSpending = async () => {
    await loadLedger();
    element("spent").textContent = `$${apiSpentUSD().toFixed(2)} used in this period, by Claude Code's own estimate.`;
  };

  const showFolder = () => {
    element("folder").textContent = prefs.defaultFolder || "No folder";
    element("folder-clear").disabled = !prefs.defaultFolder;
  };

  onClick("check", showStatus);
  element("executable").addEventListener("change", showStatus);
  onClick("key-save", async () => {
    const key = element("key").value.trim();
    if (!key.startsWith("sk-ant-")) throw new Error("That does not look like an Anthropic API key. Keys start with sk-ant-.");
    await saveApiKey(key);
    showKey();
  });
  onClick("key-remove", () => {
    removeApiKey();
    showKey();
  });
  onClick("folder-choose", async () => {
    const path = await chooseFolder(window, "Choose a Folder for New Conversations");
    if (path && confirmFolder(window, path)) prefs.setDefaultFolder(path);
    showFolder();
  });
  onClick("folder-clear", () => {
    prefs.setDefaultFolder("");
    showFolder();
  });
  element("quick-prompts").placeholder = DEFAULT_QUICK_PROMPTS;
  element("translation-language").placeholder = `${defaultLanguage()} (automatic)`;

  showKey();
  showFolder();
  void showStatus();
  void showSpending();
  // The spending depends on the day on which the budget starts over.
  window.addEventListener("unload", prefs.observe(() => void showSpending()), { once: true });
}
