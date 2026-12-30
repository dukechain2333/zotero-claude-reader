// Adds the plugin's buttons and menu items to Zotero's reader.

import type { TextAttachment } from "../../shared/types.ts";
import { errorMessage, logError, PLUGIN_ID } from "../env.ts";
import { prefs } from "../prefs.ts";
import { controllerFor } from "../ui/controller.ts";
import { showChat } from "../ui/panel.ts";
import { cancelCapture } from "./capture.ts";
import { activeView, clearSelection, currentPageIndex, pdfApplication, renderPageRegions, toPlain } from "./view.ts";

const SVG = "http://www.w3.org/2000/svg";
const ELEMENT_CLASS = "claude-reader-element";

/** A dashed frame with a speech bubble: "ask about this region". */
const REGION_ICON = [
  "M3 7V5a2 2 0 0 1 2-2h2M10 3h2M15 3h0a2 2 0 0 1 2 2v2M3 10v3M7 17H5a2 2 0 0 1-2-2",
  "M10 10.5h7M10 10.5v4.75h1.5v2.25l2.5-2.25h3v-4.75",
];

export function registerReaderHooks(): void {
  const on = (type: string, handler: (event: any) => void) =>
    Zotero.Reader.registerEventListener(type, handler, PLUGIN_ID);

  on("renderTextSelectionPopup", ({ reader, doc, params, append }) => {
    const selection = toPlain(params.annotation);
    const row = doc.createElement("div");
    row.className = ELEMENT_CLASS;
    Object.assign(row.style, { display: "flex", gap: "4px" });
    const addButton = (label: string, onClick: () => void) => {
      const button = doc.createElement("button");
      button.className = "toolbar-button wide-button";
      button.style.flex = "1";
      button.textContent = label;
      button.addEventListener("click", onClick);
      row.append(button);
    };
    const attach = () => {
      controllerFor(reader).addText({ text: selection.text, source: sourceOf(reader, selection) });
      // Also closes the pop-up, which would otherwise cover the page.
      clearSelection(reader);
    };
    addButton("Ask Claude", () => run(reader, async () => attach()));
    // The first quick prompt is one click away.
    const preset = prefs.quickPrompts[0];
    if (preset) {
      addButton(preset.label, () =>
        run(reader, async () => {
          attach();
          controllerFor(reader).actions.send(preset.prompt);
        }),
      );
    }
    append(row);
  });

  on("renderToolbar", ({ reader, doc, append }) => append(createToolbarButton(reader, doc)));

  on("createViewContextMenu", ({ reader, append }) => {
    append({ label: "Ask Claude About a Region…", onCommand: () => askAboutRegion(reader) });
    if (!pdfApplication(activeView(reader))) return;
    append({
      label: "Ask Claude About This Page",
      onCommand: () => run(reader, () => controllerFor(reader).attachPage(currentPageIndex(reader) ?? 0)),
    });
  });

  on("createAnnotationContextMenu", ({ reader, params, append }) => {
    const ids: string[] = toPlain(params.ids);
    append({ label: "Ask Claude", onCommand: () => run(reader, () => attachAnnotations(reader, ids)) });
  });

  addToOpenReaders();
}

/** Removes the plugin's buttons. Zotero drops the event listeners by itself. */
export function removeReaderElements(): void {
  for (const reader of Zotero.Reader._readers) {
    cancelCapture(reader);
    const elements = reader._iframeWindow?.document.querySelectorAll(`.${ELEMENT_CLASS}`) ?? [];
    // Each one is in a section of its own.
    for (const element of elements) element.closest(".section").remove();
  }
}

/** A reader asks for toolbar buttons only once, when it opens. */
function addToOpenReaders(): void {
  for (const reader of Zotero.Reader._readers) {
    const doc = reader._iframeWindow?.document;
    const sections = doc?.querySelector(".toolbar .custom-sections");
    if (!sections || sections.querySelector(`.${ELEMENT_CLASS}`)) continue;
    const section = doc.createElement("div");
    section.className = "section";
    section.append(createToolbarButton(reader, doc));
    sections.append(section);
  }
}

function createToolbarButton(reader: any, doc: any): any {
  const button = doc.createElement("button");
  button.className = `toolbar-button ${ELEMENT_CLASS}`;
  button.title = "Ask Claude About a Region";
  button.tabIndex = -1;
  button.append(createIcon(doc));
  button.addEventListener("click", () => askAboutRegion(reader));
  return button;
}

function askAboutRegion(reader: any): void {
  if (cancelCapture(reader)) return;
  controllerFor(reader)
    .captureRegion()
    .then((captured) => (captured ? showChat(reader) : null))
    .catch((error) => reportError(reader, error));
}

/** Adds something to the draft and shows the chat. */
function run(reader: any, task: () => Promise<void>): void {
  task()
    .then(() => showChat(reader))
    .catch((error) => reportError(reader, error));
}

function reportError(reader: any, error: unknown): void {
  logError(error);
  Services.prompt.alert(reader._window, "Claude Reader", errorMessage(error));
}

function sourceOf(reader: any, annotation: any): TextAttachment["source"] {
  const { position, pageLabel } = annotation;
  return {
    attachmentKey: Zotero.Items.get(reader.itemID).key,
    ...(typeof position?.pageIndex === "number" ? { pageIndex: position.pageIndex } : {}),
    ...(pageLabel ? { pageLabel } : {}),
    position,
  };
}

async function attachAnnotations(reader: any, ids: string[]): Promise<void> {
  const controller = controllerFor(reader);
  const { libraryID } = Zotero.Items.get(reader.itemID);
  for (const id of ids) {
    const item = Zotero.Items.getByLibraryAndKey(libraryID, id);
    if (!item) continue;
    const position = JSON.parse(item.annotationPosition);
    const source = sourceOf(reader, { position, pageLabel: item.annotationPageLabel });
    const comment: string = item.annotationComment ?? "";
    if (item.annotationType === "image" || item.annotationType === "ink") {
      const region = { pageIndex: position.pageIndex, rect: position.rects?.[0] ?? boundsOf(position) };
      const image = await renderPageRegions(activeView(reader), [region]);
      await controller.addCapture({ image, source }, "annotation");
      if (comment) controller.addText({ text: comment, source });
    } else if (item.annotationText) {
      controller.addText({ text: item.annotationText, ...(comment ? { comment } : {}), source });
    } else if (comment) {
      controller.addText({ text: comment, source });
    }
  }
}

/** Bounding box of a drawing, with a small margin. */
function boundsOf({ paths, width = 1 }: { paths: number[][]; width?: number }): [number, number, number, number] {
  const points = paths.flat();
  const xs = points.filter((_, index) => index % 2 === 0);
  const ys = points.filter((_, index) => index % 2 === 1);
  const margin = width + 6;
  return [Math.min(...xs) - margin, Math.min(...ys) - margin, Math.max(...xs) + margin, Math.max(...ys) + margin];
}

function createIcon(doc: any): any {
  const svg = doc.createElementNS(SVG, "svg");
  for (const [name, value] of Object.entries({
    width: "20",
    height: "20",
    viewBox: "0 0 20 20",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.25",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  })) {
    svg.setAttribute(name, value);
  }
  for (const d of REGION_ICON) {
    const path = doc.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
