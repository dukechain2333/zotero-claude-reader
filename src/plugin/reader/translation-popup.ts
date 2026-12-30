// Shows translations in the pop-up that the reader opens for selected text.
// They exist only there, and are gone as soon as the pop-up closes.

import { Run, toTurnError } from "../claude/run.ts";
import { translate } from "../translation.ts";
import { placeSelectionPopup } from "./view.ts";

const BOX_CLASS = "claude-reader-translation";
/** How often to look whether the pop-up is still open. The reader does not tell. */
const CHECK_INTERVAL_MS = 300;
const COPIED_MS = 1500;

const STYLES = `
.selection-popup:has(.${BOX_CLASS}) { width: min(380px, calc(100% - 40px)); max-width: none; }
.${BOX_CLASS} { padding-top: 8px; }
.${BOX_CLASS} .text {
  max-height: 260px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 2px;
  color: var(--fill-primary);
  font-size: 13px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  cursor: text;
  user-select: text;
}
.${BOX_CLASS}[data-state="waiting"] .text { color: var(--fill-secondary); }
.${BOX_CLASS}[data-state="failed"] .text { color: var(--accent-red); }
.${BOX_CLASS} button {
  margin-inline-start: auto;
  margin-top: 4px;
  padding: 2px 6px;
  border-radius: 5px;
  color: var(--fill-secondary);
}
.${BOX_CLASS} button:hover { background: var(--fill-quinary); }
`;

interface Translation {
  text: string;
  box: any;
  close(): void;
}

/** What is open in each reader. */
const translations = new WeakMap<object, Translation>();

/**
 * The translation of a text that is already open. The reader sometimes builds
 * the pop-up again while it stays open, for example when an EPUB scrolls.
 */
export function openTranslation(reader: any, text: string): any {
  const translation = translations.get(reader);
  return translation?.text === text ? translation.box : null;
}

/** Translates a text into the pop-up, below the plugin's buttons. */
export function showTranslation(reader: any, buttons: any, passage: { title: string; text: string }): void {
  translations.get(reader)?.close();

  const doc = buttons.ownerDocument;
  const create = (name: string, className: string, text = "") => {
    const element = doc.createElement(name);
    element.className = className;
    element.textContent = text;
    return element;
  };
  const box = create("div", BOX_CLASS);
  const output = create("div", "text");
  output.dir = "auto";
  box.append(create("style", "", STYLES), output);
  buttons.after(box);

  const run = new Run();
  const translation = {
    text: passage.text,
    box,
    close: () => {
      run.stop();
      clearInterval(timer);
      if (!isGone(box)) box.remove();
      if (translations.get(reader) === translation) translations.delete(reader);
    },
  };
  translations.set(reader, translation);
  const timer = setInterval(() => {
    if (isGone(box) || !box.isConnected) translation.close();
  }, CHECK_INTERVAL_MS);

  let height = 0;
  const show = (state: "waiting" | "writing" | "done" | "failed", text: string) => {
    if (run.stopped || isGone(box)) return;
    box.dataset.state = state;
    output.textContent = text;
    if (state === "done") box.append(createCopyButton(doc, text));
    // The reader only measures the pop-up when it opens.
    if (box.offsetHeight === height) return;
    height = box.offsetHeight;
    placeSelectionPopup(reader);
  };
  show("waiting", "Translating…");
  translate(run, passage, (text) => {
    if (text.trim()) show("writing", text);
  }).then(
    (text) => show("done", text),
    (error) => show("failed", toTurnError(error).message),
  );
}

/** True when the document of an element does not exist any more, because its tab was closed. */
function isGone(element: any): boolean {
  return Components.utils.isDeadWrapper(element) || !element.ownerDocument.defaultView;
}

function createCopyButton(doc: any, text: string): any {
  const button = doc.createElement("button");
  button.textContent = "Copy";
  button.addEventListener("click", () => {
    Zotero.Utilities.Internal.copyTextToClipboard(text);
    button.textContent = "Copied";
    setTimeout(() => {
      if (!isGone(button)) button.textContent = "Copy";
    }, COPIED_MS);
  });
  return button;
}
