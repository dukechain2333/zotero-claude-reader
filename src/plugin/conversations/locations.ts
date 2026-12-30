// Working directories for conversations.
//
// Claude Code always runs in some folder. "No folder" is a feature of Claude's
// desktop app: it gives each such session an empty folder of its own under
// `scratch-workspaces/<account>/<organization>` and hides that folder in the UI.
// The plugin uses the same layout, so a conversation opened in the app also shows
// up there as "No folder". Without the app, the plugin uses a folder of its own.

import { dataDir, homeDir, log, newId, readJSON } from "../env.ts";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Creates an empty working directory for a conversation without a folder. */
export async function createScratchDir(conversationId: string): Promise<string> {
  const root = await desktopScratchRoot();
  if (root) {
    const path = PathUtils.join(root, scratchName(new Date()));
    try {
      await ensureDir(path);
      return path;
    } catch (error) {
      log(`Cannot use the Claude app's scratch folder: ${error}`);
    }
  }
  const path = dataDir("scratch", conversationId);
  await ensureDir(path);
  return path;
}

/** The Claude app removes scratch folders that look unused, so recreate them. */
export async function ensureDir(path: string): Promise<void> {
  await IOUtils.makeDirectory(path, { ignoreExisting: true, createAncestors: true });
}

export async function isFolder(path: string): Promise<boolean> {
  try {
    return (await IOUtils.stat(path)).type === "directory";
  } catch {
    return false;
  }
}

function scratchName(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `scratch-${day}-${newId().slice(0, 6)}`;
}

async function desktopScratchRoot(): Promise<string | null> {
  const root = PathUtils.join(desktopDataDir(), "scratch-workspaces");
  if (!(await isFolder(root))) return null;
  // Only the two ids are read. Sign-in tokens are kept elsewhere and never touched.
  const configDir = Services.env.get("CLAUDE_CONFIG_DIR") || homeDir();
  const config = await readJSON<any>(PathUtils.join(configDir, ".claude.json"));
  const { accountUuid, organizationUuid } = config?.oauthAccount ?? {};
  if (!UUID.test(accountUuid) || !UUID.test(organizationUuid)) return null;
  return PathUtils.join(root, accountUuid, organizationUuid);
}

function desktopDataDir(): string {
  if (Zotero.isMac) return PathUtils.join(homeDir(), "Library", "Application Support", "Claude");
  if (Zotero.isWin) return PathUtils.join(Services.env.get("APPDATA") || homeDir(), "Claude");
  return PathUtils.join(Services.env.get("XDG_CONFIG_HOME") || PathUtils.join(homeDir(), ".config"), "Claude");
}
