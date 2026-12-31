// Small wrappers around the Zotero and Gecko APIs that most modules need.

export const PLUGIN_ID = "zotero-claude-reader@local";
export const CONTENT_URL = "chrome://claude-reader/content/";

export function log(message: string): void {
  Zotero.debug(`[Claude Reader] ${message}`);
}

export function logError(error: unknown): void {
  // Gecko's Subprocess rejects with plain objects, which Zotero logs as "[object Object]".
  const isPlainObject = typeof error === "object" && error !== null && !("stack" in error);
  Zotero.logError(isPlainObject ? errorMessage(error) : error);
}

export function newId(): string {
  return Services.uuid.generateUUID().toString().slice(1, -1);
}

/** Zotero's main window. On a Mac, the user can close it and go on reading in another one. */
export async function mainWindow(): Promise<any> {
  if (!Zotero.getMainWindow()) Zotero.openMainWindow();
  for (let attempt = 0; attempt < 150; attempt++) {
    const window = Zotero.getMainWindow();
    // Zotero creates this list last.
    if (window?.ZoteroPane?.collectionsView) return window;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("Zotero's main window did not open.");
}

export function homeDir(): string {
  return Services.dirsvc.get("Home", Components.interfaces.nsIFile).path;
}

/** Folder for everything the plugin stores, inside Zotero's data directory. */
export function dataDir(...parts: string[]): string {
  return PathUtils.join(Zotero.DataDirectory.dir, "claude-reader", ...parts);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error || (error as any)?.message
    ? String((error as any).message)
    : String(error);
}

export async function readJSON<T>(path: string): Promise<T | null> {
  try {
    return (await IOUtils.readJSON(path)) as T;
  } catch (error) {
    if ((error as any)?.name !== "NotFoundError") logError(error);
    return null;
  }
}

/** Writes through a temporary file, so a crash cannot leave half a file. */
export async function writeJSON(path: string, value: unknown): Promise<void> {
  await IOUtils.makeDirectory(PathUtils.parent(path), { ignoreExisting: true, createAncestors: true });
  await IOUtils.writeJSON(path, value, { tmpPath: `${path}.tmp` });
}
