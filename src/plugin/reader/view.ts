// Access to parts of Zotero's reader that have no public API. Everything that
// depends on reader internals lives here and in capture.ts, so an update of
// Zotero that changes them has a small and known impact.

import type { SourceLocation } from "../../shared/types.ts";
import { mainWindow } from "../env.ts";
import { MAX_EDGE, type RenderedImage } from "../images.ts";
import type { Box } from "./marks.ts";

/** A rectangle in the coordinates of the reader's own document. */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A part of a PDF page, in PDF units with the origin at the bottom left. */
export interface PageRegion {
  pageIndex: number;
  rect: [number, number, number, number];
}

/** 216 dpi, sharp enough for small formulas. */
const RENDER_SCALE = 3;
/** Gap between page parts when a region spans several pages. */
const PART_GAP = 12;

const NO_LABELS: string[] = [];

/** Opens a file, or brings it to the front, and waits for its reader. */
export async function openFile(itemID: number, location?: object): Promise<any> {
  const isOpen = Zotero.Reader._readers.some((reader: any) => reader.itemID === itemID && !reader._isTabClosed);
  const options = { openInWindow: Zotero.Prefs.get("openReaderInNewWindow") };
  // Zotero needs it even for a file in a window of its own.
  await mainWindow();
  const opened = await Zotero.Reader.open(itemID, isOpen ? undefined : location, options);
  if (opened) {
    await opened._initPromise;
    if (isOpen && location) {
      // Zotero itself would scroll before the tab is on screen, which often has no effect.
      await untilDrawn(opened._iframeWindow);
      opened.navigate(location);
    }
    return opened;
  }
  // Zotero does not wait for a tab from the last session, which has no reader until the user selects it.
  for (let attempt = 0; attempt < 100; attempt++) {
    const reader = Zotero.Reader._readers.find((candidate: any) => candidate.itemID === itemID && !candidate._isTabClosed);
    if (reader) {
      await reader._initPromise;
      return reader;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Zotero did not open the file.");
}

function untilDrawn(window: any): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    // Nothing is drawn while another window covers this one.
    setTimeout(resolve, 1000);
  });
}

/** The views on screen, two when the reader is split. Reading Mode covers a view with another one. */
export function getViews(reader: any): any[] {
  const internal = reader._internalReader;
  return [
    internal?._primarySDTView ?? internal?._primaryView,
    internal?._secondarySDTView ?? internal?._secondaryView,
  ].filter((view) => view?._iframeWindow);
}

/** Every view, including those behind Reading Mode. */
export function allViews(reader: any): any[] {
  const internal = reader._internalReader;
  return [
    internal?._primaryView,
    internal?._secondaryView,
    internal?._primarySDTView,
    internal?._secondarySDTView,
  ].filter(Boolean);
}

/** The view of the file itself, which knows its pages even in Reading Mode. */
export function fileView(reader: any): any {
  return reader._internalReader?._primaryView;
}

/** The view the user worked in last. */
export function activeView(reader: any): any {
  return reader._internalReader?._lastView ?? getViews(reader)[0];
}

export function pdfApplication(view: any): any {
  return view?._iframeWindow?.PDFViewerApplication;
}

/** Position of a view's frame in the reader's document. */
export function frameRect(view: any): Rect {
  const { left, top, right, bottom } = view._iframeWindow.frameElement.getBoundingClientRect();
  return { left, top, right, bottom };
}

/** The element that scrolls when the user scrolls the view. */
export function scrollerOf(view: any): any {
  const { document } = view._iframeWindow;
  return document.getElementById("viewerContainer") ?? document.scrollingElement;
}

export function currentPageIndex(reader: any): number | undefined {
  // In Reading Mode, the view behind it follows along.
  const application = pdfApplication(activeView(reader)) ?? pdfApplication(fileView(reader));
  const number = application?.pdfViewer?.currentPageNumber;
  return typeof number === "number" ? number - 1 : undefined;
}

/** Page number as Zotero shows it, including what the user corrected by hand. */
export function pageLabelOf(reader: any, pageIndex: number): string {
  return String(fileView(reader)._getPageLabel(pageIndex, true));
}

const labelCache = new WeakMap<object, string[]>();

/** Printed page labels by page index, or an empty list if they are just 1, 2, 3, … */
export function pageLabels(reader: any): string[] {
  const internal = reader._internalReader;
  // A chat that is hidden can still belong to a document that is closed.
  if (!internal || Components.utils.isDeadWrapper(internal)) return NO_LABELS;
  // Zotero replaces this list when it has finished reading the file.
  const source = fileView(reader)?._pageLabels;
  if (!source) return NO_LABELS;
  let labels = labelCache.get(source);
  if (!labels) {
    labels = Array.from<unknown>(source).map(String);
    if (labels.every((label, index) => label === String(index + 1))) labels = NO_LABELS;
    labelCache.set(source, labels);
  }
  return labels;
}

/** Splits a rectangle on screen into parts of the PDF pages it covers. */
export function toPageRegions(view: any, rect: Rect): PageRegion[] {
  const frame = frameRect(view);
  const regions: PageRegion[] = [];
  for (const [pageIndex, page] of Array.from<any>(pdfApplication(view).pdfViewer._pages).entries()) {
    const box = page.div.getBoundingClientRect();
    const originX = frame.left + box.left + page.div.clientLeft;
    const originY = frame.top + box.top + page.div.clientTop;
    const left = Math.max(rect.left, originX);
    const top = Math.max(rect.top, originY);
    const right = Math.min(rect.right, originX + page.div.clientWidth);
    const bottom = Math.min(rect.bottom, originY + page.div.clientHeight);
    // Skip slivers of a neighbouring page.
    if (right - left < 4 || bottom - top < 4) continue;
    const [x1, y1] = page.viewport.convertToPdfPoint(left - originX, top - originY);
    const [x2, y2] = page.viewport.convertToPdfPoint(right - originX, bottom - originY);
    regions.push({
      pageIndex,
      rect: [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)],
    });
  }
  return regions;
}

async function getPage(view: any, pageIndex: number): Promise<any> {
  const page = await pdfApplication(view).pdfDocument.getPage(pageIndex + 1);
  // Gecko hides the methods of objects that a web page's promise delivers.
  return Components.utils.waiveXrays(page);
}

/** The whole page as a region. */
export async function wholePage(view: any, pageIndex: number): Promise<PageRegion> {
  const page = await getPage(view, pageIndex);
  return { pageIndex, rect: Array.from<number>(page.view) as PageRegion["rect"] };
}

/** Renders page regions from the PDF itself, stacked below each other. */
export async function renderPageRegions(view: any, regions: PageRegion[]): Promise<RenderedImage> {
  const window = view._iframeWindow;
  const pages = await Promise.all(regions.map(({ pageIndex }) => getPage(view, pageIndex)));

  // PDF.js runs in the page's own compartment and can only read objects that
  // were created there.
  const pageObject = (values: Record<string, unknown>) => Object.assign(new window.Object(), values);
  const measure = (scale: number) =>
    regions.map(({ rect }, i) => {
      const [x1, y1, x2, y2] = pages[i]
        .getViewport(pageObject({ scale }))
        .convertToViewportRectangle(window.Array.of(...rect));
      return {
        left: Math.min(x1, x2),
        top: Math.min(y1, y2),
        width: Math.max(1, Math.round(Math.abs(x2 - x1))),
        height: Math.max(1, Math.round(Math.abs(y2 - y1))),
      };
    });
  const total = (parts: { width: number; height: number }[]) => ({
    width: Math.max(...parts.map((part) => part.width)),
    height: parts.reduce((sum, part) => sum + part.height, PART_GAP * (parts.length - 1)),
  });

  const natural = total(measure(1));
  const scale = Math.min(RENDER_SCALE, MAX_EDGE / Math.max(natural.width, natural.height));
  const parts = measure(scale);
  const { width, height } = total(parts);

  const createCanvas = (canvasWidth: number, canvasHeight: number) => {
    const canvas = window.document.createElement("canvas");
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    const context = canvas.getContext("2d", pageObject({ alpha: false }));
    // Zotero recolors pages for its dark themes. Claude gets the original colors.
    context.skipBlender = true;
    context.fillStyle = "white";
    context.fillRect(0, 0, canvasWidth, canvasHeight);
    return { canvas, context };
  };

  const target = createCanvas(width, height);
  let y = 0;
  for (const [i, part] of parts.entries()) {
    const viewport = pages[i].getViewport(
      pageObject({ scale, offsetX: -part.left, offsetY: -part.top }),
    );
    const source = createCanvas(part.width, part.height);
    await pages[i].render(pageObject({ canvasContext: source.context, viewport })).promise;
    target.context.drawImage(source.canvas, 0, y);
    source.canvas.width = 0;
    y += part.height + PART_GAP;
  }
  const url: string = target.canvas.toDataURL("image/png");
  target.canvas.width = 0;
  return { data: decodeDataURL(url), width, height };
}

/** Takes a picture of the screen. For EPUBs and web snapshots. */
export async function renderScreenRegion(reader: any, view: any, rect: Rect): Promise<RenderedImage> {
  const window = reader._window;
  const frame = frameRect(view);
  const left = Math.max(rect.left, frame.left);
  const top = Math.max(rect.top, frame.top);
  const area = new window.DOMRect(
    left,
    top,
    Math.min(rect.right, frame.right) - left,
    Math.min(rect.bottom, frame.bottom) - top,
  );
  const scale = Math.min(RENDER_SCALE, MAX_EDGE / Math.max(area.width, area.height));
  // Web pages often have no background of their own. The reader picks the text color to match
  // this one, so anything else could make the text unreadable in the dark theme.
  const root = view._iframeWindow.document.documentElement;
  const background = root.style.getPropertyValue("--background-color") || "white";
  const bitmap = await reader._iframeWindow.browsingContext.currentWindowGlobal.drawSnapshot(
    area,
    scale,
    background,
  );
  const canvas = new window.OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  const image = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return { data: new Uint8Array(await blob.arrayBuffer()), ...image };
}

function decodeDataURL(url: string): Uint8Array {
  const binary = atob(url.slice(url.indexOf(",") + 1));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export function clearSelection(reader: any): void {
  for (const view of getViews(reader)) {
    view.clearSelection();
    // A PDF view only draws the change when it is told to.
    view._render?.();
  }
}

/** Lets the reader find a new place for the pop-up of the selection, after its size has changed. */
export function placeSelectionPopup(reader: any): void {
  for (const view of getViews(reader)) {
    const popup = view._selectionPopup;
    // The first name is the one of PDF views.
    const set = view._onSetSelectionPopup ?? view._options?.onSetSelectionPopup;
    // With the same annotation in it, the reader keeps what plugins have added to the pop-up.
    if (popup && set) set(Object.assign(new view._iframeWindow.Object(), popup));
  }
}

/** Copies a value out of the reader's compartment. */
export function toPlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

/** Scrolls the reader to a selection and highlights it briefly. */
export function showSource(reader: any, source: SourceLocation): void {
  if (source.position) reader.navigate({ position: source.position });
  else if (source.pageIndex !== undefined) reader.navigate({ pageIndex: source.pageIndex });
}

// For the marks of conversations

/** Lets the reader's own code call a function of the plugin. */
function toReader(view: any, callback: (...args: any[]) => void): any {
  return Components.utils.exportFunction(callback, view._iframeWindow);
}

/** Calls the listener when a view was added, such as the second half of a split reader. */
export function onNewView(reader: any, listener: () => void): () => void {
  const internal = reader._internalReader;
  const observer = new reader._iframeWindow.MutationObserver(listener);
  for (const container of [internal._primaryViewContainer, internal._secondaryViewContainer]) {
    if (container) observer.observe(container, { childList: true });
  }
  return () => observer.disconnect();
}

/** Calls the listener when a page was rendered, or when a text was laid out again. */
export function onLayout(view: any, listener: () => void): () => void {
  const eventBus = pdfApplication(view)?.eventBus;
  if (eventBus) {
    const callback = toReader(view, listener);
    eventBus.on("pagerendered", callback);
    return () => eventBus.off("pagerendered", callback);
  }
  // Nothing outside of the view can tell when an EPUB turns a page or changes its font.
  const original = view._handleViewUpdate;
  view._handleViewUpdate = toReader(view, () => {
    original.call(view);
    listener();
  });
  return () => {
    delete view._handleViewUpdate;
  };
}

/** Calls the listener after a click that selected nothing and hit no link or annotation. */
export function onTap(view: any, listener: (event: MouseEvent) => void): () => void {
  // The reader looks for this callback, which only Zotero's mobile apps use.
  const [owner, name] = pdfApplication(view) ? [view, "_onBackdropTap"] : [view._options, "onBackdropTap"];
  if (!owner || owner[name]) return () => {};
  owner[name] = toReader(view, listener);
  return () => {
    owner[name] = undefined;
  };
}

/** True when a view shows light text on a dark page. */
export function isDark(view: any): boolean {
  return view._themeColorScheme === "dark";
}

const RENDERED = 3;

/** The pages of a PDF that are rendered right now. */
export function renderedPages(view: any): any[] {
  return Array.from<any>(pdfApplication(view).pdfViewer._pages).filter((page) => page.renderingState === RENDERED);
}

/** Converts a rectangle in PDF units into one inside a page, in pixels at a zoom of 100%. */
export function toPageBox(page: any, [x1, y1, x2, y2]: Box): Box {
  const { transform, scale } = page.viewport;
  const [a, b, c, d, e, f] = Array.from<number>(transform) as [number, number, number, number, number, number];
  const xs = [a * x1 + c * y1 + e, a * x2 + c * y2 + e].map((x) => x / scale);
  const ys = [b * x1 + d * y1 + f, b * x2 + d * y2 + f].map((y) => y / scale);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Where the text at a position is in an EPUB or snapshot, relative to the reader's overlay. */
export function boxesOf(view: any, position: unknown): Box[] {
  const { document } = view._iframeWindow;
  let range: any;
  try {
    // Null for a chapter that is not on screen.
    range = view.toDisplayedRange(Components.utils.cloneInto(position, view._iframeWindow));
  } catch {
    // The file can have changed since.
  }
  if (!range) return [];
  const overlay = document.getElementById("annotation-overlay").shadowRoot.getElementById("annotation-render-root");
  const origin = overlay.getBoundingClientRect();
  const boxes: Box[] = [];
  const add = (part: any) => {
    for (const { left, top, right, bottom } of Array.from<DOMRect>(part.getClientRects())) {
      if (right <= left || bottom <= top) continue;
      boxes.push([left - origin.left, top - origin.top, right - origin.left, bottom - origin.top]);
    }
  };
  // One text node after the other, because the rectangles of nested elements overlap.
  const walker = document.createTreeWalker(range.commonAncestorContainer, SHOW_TEXT);
  let node = range.commonAncestorContainer.nodeType === TEXT_NODE ? walker.currentNode : walker.nextNode();
  for (; node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const part = document.createRange();
    part.selectNodeContents(node);
    if (node === range.startContainer) part.setStart(node, range.startOffset);
    if (node === range.endContainer) part.setEnd(node, range.endOffset);
    add(part);
  }
  // A figure has no text.
  if (!boxes.length) add(range);
  return boxes;
}

const SHOW_TEXT = 4;
const TEXT_NODE = 3;
const FIGURE = /^(img|svg|canvas|video|math)$/i;

/** The position of the text and figures inside a rectangle of an EPUB or snapshot. */
export function positionInRect(view: any, rect: Rect): unknown {
  const { document } = view._iframeWindow;
  const frame = frameRect(view);
  const [left, right] = [rect.left - frame.left, rect.right - frame.left];
  const [top, bottom] = [rect.top - frame.top, rect.bottom - frame.top];
  const range = document.createRange();
  let isEmpty = true;
  const include = (node: any, offset: number) => {
    if (isEmpty) {
      range.setStart(node, offset);
      range.collapse(true);
      isEmpty = false;
      return;
    }
    const side = range.comparePoint(node, offset);
    if (side < 0) range.setStart(node, offset);
    else if (side > 0) range.setEnd(node, offset);
  };
  // Try points all over the rectangle, because it can cover a part of a column only.
  const STEPS = 8;
  for (let i = 0; i <= STEPS; i++) {
    for (let j = 0; j <= STEPS; j++) {
      const x = left + 1 + ((right - left - 2) * i) / STEPS;
      const y = top + 1 + ((bottom - top - 2) * j) / STEPS;
      const figure = document.elementFromPoint(x, y)?.closest("svg, math, img, canvas, video");
      if (figure && FIGURE.test(figure.localName)) {
        const index = Array.from(figure.parentNode.childNodes).indexOf(figure);
        include(figure.parentNode, index);
        include(figure.parentNode, index + 1);
        continue;
      }
      const caret = document.caretPositionFromPoint(x, y);
      const at = caret?.getClientRect();
      // Next to the text, the caret snaps to a place that can be far away.
      if (!at || at.right < left || at.left > right || at.bottom < top || at.top > bottom) continue;
      include(caret.offsetNode, caret.offset);
    }
  }
  if (isEmpty || range.collapsed) return undefined;
  const selector = view.toSelector(range);
  return selector ? toPlain(selector) : undefined;
}
