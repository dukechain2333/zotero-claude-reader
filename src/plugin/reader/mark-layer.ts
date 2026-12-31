// Draws the marks of conversations into the views of a reader. They are not
// Zotero annotations: they look different, and they never end up in the user's
// annotation list, exports or notes.

import type { Message, PaperRef } from "../../shared/types.ts";
import { onConversationsChange, paperId } from "../conversations/store.ts";
import { logError } from "../env.ts";
import { listConversations } from "../notes/sync.ts";
import { prefs } from "../prefs.ts";
import { paperOf } from "./document.ts";
import { type Box, type Mark, marksOf, toBlocks, toLines } from "./marks.ts";
import {
  allViews,
  boxesOf,
  frameRect,
  getViews,
  isDark,
  onLayout,
  onNewView,
  onTap,
  pdfApplication,
  renderedPages,
  toPageBox,
} from "./view.ts";

const LAYER_CLASS = "claude-reader-marks";
const SVG = "http://www.w3.org/2000/svg";
const BADGE_SIZE = 10;

const STYLES = `
.${LAYER_CLASS} { --claude: #d97757; --base: white; display: contents; }
.${LAYER_CLASS}.dark, [data-color-scheme="dark"] ~ .${LAYER_CLASS} { --base: black; }
.${LAYER_CLASS} * { position: absolute; box-sizing: border-box; pointer-events: none; }
/* The colors are opaque in here, so that marks in the same place do not add up to a darker one. */
.${LAYER_CLASS} > .fills { z-index: 1; top: 0; left: 0; mix-blend-mode: multiply; }
.${LAYER_CLASS}.dark > .fills,
[data-color-scheme="dark"] ~ .${LAYER_CLASS} > .fills { mix-blend-mode: plus-lighter; }
.${LAYER_CLASS} .fill {
  z-index: 1;
  border-bottom: 1.5px dashed var(--claude);
  background: color-mix(in srgb, var(--claude) 26%, var(--base));
}
.${LAYER_CLASS} .region {
  z-index: 0;
  border: 1.5px dashed var(--claude);
  background: color-mix(in srgb, var(--claude) 13%, var(--base));
}
.${LAYER_CLASS} > .box { z-index: 1; border: 1.5px solid var(--claude); border-radius: 4px; }
.${LAYER_CLASS} > .whole-page { z-index: 1; inset: 3px; border: 2px dashed var(--claude); border-radius: 4px; }
.${LAYER_CLASS} > .badge {
  z-index: 5;
  aspect-ratio: 1;
  transform: translate(calc(-100% - 70% * var(--shift)), -40%);
  cursor: pointer;
  pointer-events: auto;
}
.${LAYER_CLASS} > .badge:hover { filter: brightness(0.85); }
.${LAYER_CLASS} > .page-badge { inset: 9px 9px auto auto; transform: none; }
.${LAYER_CLASS} svg { position: static; display: block; width: 100%; height: 100%; }
`;

/** Called when the user clicks a mark. */
type OnOpen = (reader: any, mark: Mark) => void;

/** Lets the marks of a reader follow its conversations until `removeMarks` is called. */
export function showMarks(reader: any, onOpen: OnOpen): void {
  if (!markers.has(reader)) markers.set(reader, new ReaderMarks(reader, onOpen));
}

export function removeMarks(): void {
  for (const marker of markers.values()) marker.remove();
  markers.clear();
}

/** The mark at a point in the window of a reader. */
export function markAt(reader: any, x: number, y: number): Mark | undefined {
  return markers.get(reader)?.markAt(x, y);
}

const markers = new Map<any, ReaderMarks>();

class ReaderMarks {
  private reader: any;
  private onOpen: OnOpen;
  private attachment: any;
  private marks: Mark[] = [];
  /** Tells whether the marks can have changed, without comparing them. */
  private signature = "";
  private layers = new Map<any, ViewMarks>();
  private stopFollowing: (() => void)[] = [];

  constructor(reader: any, onOpen: OnOpen) {
    this.reader = reader;
    this.onOpen = onOpen;
    this.attachment = Zotero.Items.get(reader.itemID);
    this.start().catch(logError);
  }

  private get paper(): PaperRef {
    return paperOf(this.attachment);
  }

  private async start(): Promise<void> {
    await this.reader._initPromise;
    // The reader or the plugin can be gone by now.
    if (markers.get(this.reader) !== this || !this.reader._internalReader) return;
    this.stopFollowing = [
      onConversationsChange((paper) => {
        if (paperId(paper) === paperId(this.paper)) this.refresh().catch(logError);
      }),
      prefs.observe(() => this.draw()),
      onNewView(this.reader, () => this.addViews()),
    ];
    // A closed reader takes its views along. Only the listeners have to go.
    this.reader._iframeWindow.addEventListener("unload", () => {
      if (markers.get(this.reader) !== this) return;
      markers.delete(this.reader);
      this.stopListening();
    });
    this.addViews();
    await this.refresh();
  }

  private addViews(): void {
    const views = allViews(this.reader);
    for (const [view, layer] of this.layers) {
      if (views.includes(view)) continue;
      layer.forget();
      this.layers.delete(view);
    }
    for (const view of views) {
      if (this.layers.has(view)) continue;
      const layer = new ViewMarks(view, (mark) => this.onOpen(this.reader, mark));
      this.layers.set(view, layer);
      layer.start().then(() => layer.draw(this.marks), logError);
    }
  }

  private async refresh(): Promise<void> {
    const conversations = await listConversations(this.paper);
    const signature = conversations
      .map(({ messages }) => [...messages.map(({ id }) => id), countRemoved(messages)])
      .join();
    if (signature === this.signature) return;
    this.signature = signature;
    this.marks = marksOf(conversations, this.attachment.key);
    this.draw();
  }

  private draw(): void {
    for (const layer of this.layers.values()) layer.draw(this.marks);
  }

  markAt(x: number, y: number): Mark | undefined {
    for (const view of getViews(this.reader)) {
      const { left, top, right, bottom } = frameRect(view);
      const isInside = x >= left && x <= right && y >= top && y <= bottom;
      if (isInside) return this.layers.get(view)?.markAt(x - left, y - top);
    }
    return undefined;
  }

  private stopListening(): void {
    for (const stop of this.stopFollowing.splice(0)) stop();
  }

  remove(): void {
    this.stopListening();
    for (const layer of this.layers.values()) layer.remove();
  }
}

/** The marks in one view, of which a split reader has two. */
class ViewMarks {
  private view: any;
  private onOpen: (mark: Mark) => void;
  private marks: Mark[] = [];
  private isPDF = false;
  private started = false;
  /** What each layer shows, by the element it is in: a PDF page, or the reader's overlay. */
  private drawn = new Map<any, { layer: any; content: string }>();
  private version = 0;
  private stopListening: (() => void)[] = [];
  private styles: any;

  constructor(view: any, onOpen: (mark: Mark) => void) {
    this.view = view;
    this.onOpen = onOpen;
  }

  async start(): Promise<void> {
    await this.view.initializedPromise;
    this.isPDF = Boolean(pdfApplication(this.view));
    const redraw = () => this.redraw();
    this.stopListening = [onLayout(this.view, redraw), onTap(this.view, (event) => this.openAt(event))];
    this.started = true;
  }

  draw(marks: Mark[]): void {
    this.marks = marks;
    this.version++;
    this.redraw();
  }

  private redraw(): void {
    if (!this.started) return;
    try {
      if (this.isPDF) this.drawPages();
      else this.drawDocument();
    } catch (error) {
      // Never disturb the reader, which may call this in the middle of its own work.
      logError(error);
    }
  }

  /** PDF.js throws the content of a page away when it renders the page again. */
  private drawPages(): void {
    const { document } = this.view._iframeWindow;
    for (const page of renderedPages(this.view)) {
      const pageIndex: number = page.id - 1;
      const content = `${this.version} ${prefs.markStyle} ${isDark(this.view)} ${page.viewport.rotation}`;
      const before = this.drawn.get(page.div);
      if (before?.content === content && before.layer.parentNode === page.div) continue;
      before?.layer.remove();
      this.drawn.delete(page.div);
      const marks = this.marks
        .map((mark) => ({ mark, boxes: boxesOnPage(mark, pageIndex).map((rect) => toPageBox(page, rect)) }))
        .filter(({ mark, boxes }) => boxes.length || (!mark.position && mark.pageIndex === pageIndex));
      if (!marks.length || prefs.markStyle === "none") continue;
      this.addStyles(document.head);
      const layer = this.createLayer(document, marks, (value) => `calc(${value.toFixed(2)}px * var(--scale-factor))`);
      page.div.append(layer);
      this.drawn.set(page.div, { layer, content });
    }
  }

  /** The layer scrolls along with the text, so it is only drawn again after a new layout. */
  private drawDocument(): void {
    const root = this.view._iframeDocument.getElementById("annotation-overlay")?.shadowRoot;
    if (!root) return;
    this.drawn.get(root)?.layer.remove();
    this.drawn.delete(root);
    if (!this.marks.length || prefs.markStyle === "none") return;
    const marks = this.marks
      .filter(({ position }) => position)
      .map((mark) => ({ mark, boxes: toLines(boxesOf(this.view, mark.position)) }))
      .filter(({ boxes }) => boxes.length);
    this.addStyles(root);
    const layer = this.createLayer(this.view._iframeDocument, marks, (value) => `${value.toFixed(1)}px`);
    root.append(layer);
    this.drawn.set(root, { layer, content: "" });
  }

  private createLayer(document: any, marks: { mark: Mark; boxes: Box[] }[], length: (value: number) => string): any {
    const layer = document.createElement("div");
    layer.className = LAYER_CLASS;
    // In other files, the reader's overlay next to the layer says so.
    layer.classList.toggle("dark", this.isPDF && isDark(this.view));
    const fills = document.createElement("div");
    fills.className = "fills";
    layer.append(fills);
    const add = (mark: Mark, className: string, [left, top, right, bottom]: Partial<Box> = [], parent = layer) => {
      const element = document.createElement("div");
      element.className = className;
      element.dataset.mark = String(this.marks.indexOf(mark));
      if (left !== undefined) element.style.left = length(left);
      if (top !== undefined) element.style.top = length(top);
      if (left !== undefined && right !== undefined) element.style.width = length(right - left);
      if (top !== undefined && bottom !== undefined) element.style.height = length(bottom - top);
      parent.append(element);
      return element;
    };

    const corners: [number, number][] = [];
    for (const { mark, boxes } of marks) {
      if (!boxes.length) {
        add(mark, "whole-page");
        this.fillBadge(add(mark, "badge page-badge"), mark);
        continue;
      }
      if (prefs.markStyle === "box") {
        for (const [left, top, right, bottom] of toBlocks(boxes)) {
          add(mark, "box", [left - 2, top - 1.5, right + 2, bottom + 1.5]);
        }
      } else {
        const className = mark.kind === "region" ? "fill region" : "fill";
        for (const box of boxes) add(mark, className, box, fills);
      }
      const [left, top] = boxes[0]!;
      const badge = add(mark, "badge", [left, top]);
      // Badges of selections that start at the same place go next to each other.
      const shift = corners.filter(([x, y]) => Math.abs(x - left) < BADGE_SIZE && Math.abs(y - top) < BADGE_SIZE).length;
      corners.push([left, top]);
      badge.style.setProperty("--shift", String(shift));
      this.fillBadge(badge, mark);
    }
    // Legible when zoomed out, and not larger than the text when zoomed in.
    const size = this.isPDF ? `clamp(13px, ${length(BADGE_SIZE)}, 22px)` : "15px";
    for (const badge of layer.querySelectorAll(".badge")) badge.style.width = size;
    return layer;
  }

  private fillBadge(badge: any, mark: Mark): void {
    const document = badge.ownerDocument;
    const question = mark.question.length > 300 ? `${mark.question.slice(0, 300)}…` : mark.question;
    badge.title = `Claude: ${question}\n\nClick to open the conversation, right-click to remove the mark.`;
    badge.setAttribute("role", "button");
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    const bubble = document.createElementNS(SVG, "path");
    bubble.setAttribute("d", "M4 1.5h8A2.5 2.5 0 0 1 14.5 4v5a2.5 2.5 0 0 1-2.5 2.5H8.2l-3.7 3.3v-3.3H4A2.5 2.5 0 0 1 1.5 9V4A2.5 2.5 0 0 1 4 1.5Z");
    bubble.setAttribute("fill", "#d97757");
    bubble.setAttribute("stroke", "white");
    const lines = document.createElementNS(SVG, "path");
    lines.setAttribute("d", "M4.7 5h6.6M4.7 8h4");
    lines.setAttribute("stroke", "white");
    lines.setAttribute("stroke-width", "1.3");
    lines.setAttribute("stroke-linecap", "round");
    svg.append(bubble, lines);
    badge.append(svg);
    badge.addEventListener("click", (event: Event) => {
      event.stopPropagation();
      this.onOpen(mark);
    });
  }

  /** A click on marked text. The reader has made sure that it is not on a link or an annotation. */
  private openAt({ clientX, clientY }: { clientX: number; clientY: number }): void {
    const mark = this.find(".fill, .box", clientX, clientY);
    if (mark) this.onOpen(mark);
  }

  /** The mark at a point in the view. A marked page counts where there is no other mark. */
  markAt(x: number, y: number): Mark | undefined {
    return this.find(".badge", x, y) ?? this.find(".fill, .box", x, y) ?? this.find(".whole-page", x, y);
  }

  private find(selector: string, x: number, y: number): Mark | undefined {
    let found: Mark | undefined;
    for (const { layer } of this.drawn.values()) {
      for (const element of layer.querySelectorAll(selector)) {
        const { left, top, right, bottom } = element.getBoundingClientRect();
        // The newest one is on top.
        if (x >= left && x <= right && y >= top && y <= bottom) found = this.marks[Number(element.dataset.mark)];
      }
    }
    return found;
  }

  private addStyles(parent: any): void {
    if (this.styles?.parentNode === parent) return;
    this.styles?.remove();
    this.styles = this.view._iframeWindow.document.createElement("style");
    this.styles.textContent = STYLES;
    parent.append(this.styles);
  }

  remove(): void {
    for (const stop of this.stopListening.splice(0)) stop();
    for (const { layer } of this.drawn.values()) layer.remove();
    this.styles?.remove();
    this.forget();
  }

  /** The view is gone, together with everything that was drawn into it. */
  forget(): void {
    this.started = false;
    this.drawn.clear();
  }
}

const countRemoved = (messages: Message[]) =>
  messages
    .flatMap((message) => (message.role === "user" ? message.attachments : []))
    .filter(({ source }) => source?.unmarked).length;

function boxesOnPage({ position }: Mark, pageIndex: number): Box[] {
  if (!position) return [];
  if (position.pageIndex === pageIndex) return position.rects ?? [];
  // A selection can go on at the top of the next page.
  return position.pageIndex + 1 === pageIndex ? (position.nextPageRects ?? []) : [];
}
