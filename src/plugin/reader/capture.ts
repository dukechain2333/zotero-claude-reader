// Lets the user drag a rectangle over any part of the document.

import type { SourceLocation } from "../../shared/types.ts";
import type { RenderedImage } from "../images.ts";
import {
  fileView,
  frameRect,
  getViews,
  pageLabelOf,
  pdfApplication,
  positionInRect,
  type Rect,
  renderPageRegions,
  renderScreenRegion,
  scrollerOf,
  toPageRegions,
  wholePage,
} from "./view.ts";

export interface Capture {
  image: RenderedImage;
  source: SourceLocation;
}

/** Smaller rectangles are treated as a stray click. */
const MIN_SIZE = 8;
/** Distance from the edge where dragging starts to scroll. */
const SCROLL_ZONE = 28;
const ACCENT = "#d97757";

const pending = new WeakMap<object, () => void>();

/** Closes the selection overlay, if one is open. */
export function cancelCapture(reader: any): boolean {
  const cancel = pending.get(reader);
  cancel?.();
  return cancel !== undefined;
}

/** Resolves with the captured region, or null if the user cancels. */
export async function captureRegion(reader: any, attachmentKey: string): Promise<Capture | null> {
  cancelCapture(reader);
  const selection = await selectRectangle(reader);
  if (!selection) return null;
  const { view, rect } = selection;

  if (!pdfApplication(view)) {
    const position = positionInRect(view, rect);
    return {
      image: await renderScreenRegion(reader, view, rect),
      source: { attachmentKey, ...(position ? { position } : {}) },
    };
  }
  const regions = toPageRegions(view, rect);
  const [first, second] = regions;
  if (!first) return null;
  return {
    image: await renderPageRegions(view, regions),
    source: {
      attachmentKey,
      pageIndex: first.pageIndex,
      pageLabel: pageLabelOf(reader, first.pageIndex),
      position: {
        pageIndex: first.pageIndex,
        rects: [first.rect],
        ...(second?.pageIndex === first.pageIndex + 1 ? { nextPageRects: [second.rect] } : {}),
      },
    },
  };
}

/** Renders a whole page of the PDF. */
export async function capturePage(reader: any, pageIndex: number, attachmentKey: string): Promise<Capture> {
  const view = fileView(reader);
  return {
    image: await renderPageRegions(view, [await wholePage(view, pageIndex)]),
    source: { attachmentKey, pageIndex, pageLabel: pageLabelOf(reader, pageIndex) },
  };
}

function selectRectangle(reader: any): Promise<{ view: any; rect: Rect } | null> {
  const window = reader._iframeWindow;
  const { document } = window;
  const views = getViews(reader);

  const overlay = createElement(document, {
    position: "fixed",
    inset: "0",
    zIndex: "10000",
    cursor: "crosshair",
    outline: "none",
    // Only cover the document, so the toolbar stays usable.
    clipPath: `inset(${Math.min(...views.map((view) => frameRect(view).top))}px 0 0 0)`,
    background: "rgba(0, 0, 0, 0.06)",
  });
  overlay.tabIndex = -1;
  const box = createElement(document, {
    position: "absolute",
    display: "none",
    boxSizing: "border-box",
    border: `2px solid ${ACCENT}`,
    borderRadius: "2px",
    // Dims everything outside the rectangle.
    boxShadow: "0 0 0 100vmax rgba(0, 0, 0, 0.28)",
  });
  const hint = createElement(document, {
    position: "absolute",
    top: `${frameRect(views[0]).top + 12}px`,
    left: "50%",
    transform: "translateX(-50%)",
    padding: "6px 12px",
    borderRadius: "6px",
    background: "rgba(30, 30, 30, 0.88)",
    color: "white",
    font: "13px system-ui, sans-serif",
    pointerEvents: "none",
  });
  hint.textContent = "Drag over the part you want to ask about. Esc cancels.";
  overlay.append(box, hint);
  document.body.append(overlay);
  overlay.focus();

  return new Promise((resolve) => {
    let view: any = null;
    let pointer = { x: 0, y: 0 };
    let start = { x: 0, y: 0, scrollLeft: 0, scrollTop: 0 };
    let scrollTimer: number | undefined;

    /** The rectangle in the current scroll position, even if its start scrolled away. */
    const rectangle = (): Rect => {
      const scroller = scrollerOf(view);
      const x = start.x - (scroller.scrollLeft - start.scrollLeft);
      const y = start.y - (scroller.scrollTop - start.scrollTop);
      return {
        left: Math.min(x, pointer.x),
        top: Math.min(y, pointer.y),
        right: Math.max(x, pointer.x),
        bottom: Math.max(y, pointer.y),
      };
    };
    const draw = () => {
      const { left, top, right, bottom } = rectangle();
      Object.assign(box.style, {
        display: "block",
        left: `${left}px`,
        top: `${top}px`,
        width: `${right - left}px`,
        height: `${bottom - top}px`,
      });
    };
    const finish = (rect: Rect | null) => {
      window.clearInterval(scrollTimer);
      window.removeEventListener("keydown", onKeyDown, true);
      overlay.remove();
      pending.delete(reader);
      resolve(rect && { view, rect });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      finish(null);
    };

    overlay.addEventListener("pointerdown", (event: PointerEvent) => {
      if (event.button !== 0) return finish(null);
      event.preventDefault();
      view = views.find((candidate) => contains(frameRect(candidate), event.clientX, event.clientY));
      if (!view) return;
      const { scrollLeft, scrollTop } = scrollerOf(view);
      pointer = { x: event.clientX, y: event.clientY };
      start = { ...pointer, scrollLeft, scrollTop };
      hint.style.display = "none";
      overlay.setPointerCapture(event.pointerId);
      scrollTimer = window.setInterval(() => {
        const frame = frameRect(view);
        const step =
          pointer.y < frame.top + SCROLL_ZONE ? -12 : pointer.y > frame.bottom - SCROLL_ZONE ? 12 : 0;
        if (!step) return;
        scrollerOf(view).scrollTop += step;
        draw();
      }, 16);
    });
    overlay.addEventListener("pointermove", (event: PointerEvent) => {
      if (!view) return;
      pointer = { x: event.clientX, y: event.clientY };
      draw();
    });
    overlay.addEventListener("pointerup", () => {
      if (!view) return;
      const rect = rectangle();
      if (rect.right - rect.left >= MIN_SIZE && rect.bottom - rect.top >= MIN_SIZE) return finish(rect);
      // A click without a drag: stay in selection mode.
      window.clearInterval(scrollTimer);
      view = null;
      box.style.display = "none";
      hint.style.display = "";
    });
    overlay.addEventListener("pointercancel", () => finish(null));
    overlay.addEventListener("contextmenu", (event: Event) => event.preventDefault());
    overlay.addEventListener("wheel", (event: WheelEvent) => {
      event.preventDefault();
      const target =
        view ?? views.find((candidate) => contains(frameRect(candidate), event.clientX, event.clientY));
      if (!target) return;
      const unit = event.deltaMode === event.DOM_DELTA_LINE ? 18 : 1;
      const scroller = scrollerOf(target);
      scroller.scrollLeft += event.deltaX * unit;
      scroller.scrollTop += event.deltaY * unit;
      if (view) draw();
    });
    window.addEventListener("keydown", onKeyDown, true);
    pending.set(reader, () => finish(null));
  });
}

function contains(rect: Rect, x: number, y: number): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

function createElement(document: any, style: Record<string, string>): any {
  const element = document.createElement("div");
  Object.assign(element.style, style);
  return element;
}
