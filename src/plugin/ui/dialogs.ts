// Native dialogs.

import { prefs } from "../prefs.ts";

export function confirm(window: any, title: string, text: string, action: string): boolean {
  const { prompt } = Services;
  const flags =
    prompt.BUTTON_POS_0 * prompt.BUTTON_TITLE_IS_STRING + prompt.BUTTON_POS_1 * prompt.BUTTON_TITLE_CANCEL;
  return prompt.confirmEx(window, title, text, flags, action, null, null, null, {}) === 0;
}

/** Offers two ways to go on, of which the first one is the default. Null if the user cancels. */
export function choose(window: any, title: string, text: string, first: string, second: string): 1 | 2 | null {
  const { prompt } = Services;
  const flags =
    prompt.BUTTON_POS_0 * prompt.BUTTON_TITLE_IS_STRING +
    prompt.BUTTON_POS_1 * prompt.BUTTON_TITLE_CANCEL +
    prompt.BUTTON_POS_2 * prompt.BUTTON_TITLE_IS_STRING;
  const button = prompt.confirmEx(window, title, text, flags, first, null, second, null, {});
  return button === 0 ? 1 : button === 2 ? 2 : null;
}

export function promptText(window: any, title: string, label: string, value: string): string | null {
  const input = { value };
  return Services.prompt.prompt(window, title, label, input, null, {}) ? input.value.trim() : null;
}

/**
 * Makes sure the user trusts a folder before Claude Code runs in it. In print
 * mode Claude Code skips its own trust dialog, so the plugin has to ask.
 */
export function confirmFolder(window: any, path: string): boolean {
  if (prefs.trustedFolders.includes(path)) {
    prefs.trustFolder(path);
    return true;
  }
  const trusted = confirm(
    window,
    "Do you trust this folder?",
    `${path}\n\n` +
      "Claude will be able to read the files in this folder. From Zotero, it cannot change them or run commands.\n\n" +
      "Claude Code will also remember this folder as trusted, so only continue if you know what is in it.",
    "Trust Folder",
  );
  if (trusted) prefs.trustFolder(path);
  return trusted;
}

export async function chooseFolder(window: any, title: string): Promise<string | null> {
  const { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
  const picker = new FilePicker();
  picker.init(window, title, picker.modeGetFolder);
  return (await picker.show()) === picker.returnOK ? picker.file : null;
}

/** Asks where to save a text, and saves it there. Null if the user cancels. */
export async function saveTextFile(window: any, title: string, name: string, text: string): Promise<string | null> {
  const { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
  const picker = new FilePicker();
  picker.init(window, title, picker.modeSave);
  picker.defaultString = Zotero.File.getValidFileName(name);
  const result = await picker.show();
  if (result !== picker.returnOK && result !== picker.returnReplace) return null;
  await IOUtils.writeUTF8(picker.file, text);
  return picker.file;
}
