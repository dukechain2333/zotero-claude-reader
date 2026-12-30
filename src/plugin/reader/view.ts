// Access to parts of Zotero's reader that have no public API. Everything that
// depends on reader internals lives here and in capture.ts, so an update of
// Zotero that changes them has a small and known impact.

import type { SourceLocation } from "../../shared/types.ts";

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

export interface RenderedImage {
  data: Uint8Array;
  width: number;
  height: number;
}

/** 216 dpi, sharp enough for small formulas. */
const RENDER_SCALE = 3;
/** Claude scales larger images down, so more pixels would only cost time. */
const MAX_EDGE = 2000;
/** Gap between page parts when a region spans several pages. */
const PART_GAP = 12;

const NO_LABELS: string[] = [];

/** The open views, two when the reader is split. */
export function getViews(reader: any): any[] {
  const internal = reader._internalReader;
  return [internal?._primaryView, internal?._secondaryView].filter((view) => view?._iframeWindow);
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
  const number = pdfApplication(activeView(reader))?.pdfViewer?.currentPageNumber;
  return typeof number === "number" ? number - 1 : undefined;
}

/** Page number as Zotero shows it, including what the user corrected by hand. */
export function pageLabelOf(reader: any, pageIndex: number): string {
  return String(activeView(reader)._getPageLabel(pageIndex, true));
}

const labelCache = new WeakMap<object, string[]>();

/** Printed page labels by page index, or an empty list if they are just 1, 2, 3, … */
export function pageLabels(reader: any): string[] {
  // Zotero replaces this list when it has finished reading the file.
  const source = activeView(reader)?._pageLabels;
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

/** Reads the size of a pasted image and converts it to PNG. */
export async function toPng(window: any, data: ArrayBuffer): Promise<RenderedImage> {
  const bitmap = await window.createImageBitmap(new window.Blob([data]));
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new window.OffscreenCanvas(width, height);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return { data: new Uint8Array(await blob.arrayBuffer()), width, height };
}

export function clearSelection(reader: any): void {
  for (const view of getViews(reader)) {
    view.clearSelection();
    // A PDF view only draws the change when it is told to.
    view._render?.();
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
