// Converts images. The plugin's own scope has no canvas, so this uses the
// hidden window that every Gecko application has.

export interface RenderedImage {
  data: Uint8Array;
  width: number;
  height: number;
}

/** An image in the form that Claude and web pages take. */
export interface EncodedImage {
  type: string;
  base64: string;
}

/** Claude scales larger images down, so more pixels would only cost time. */
export const MAX_EDGE = 2000;
/** Longest edge of a picture that Claude has drawn. */
const PICTURE_EDGE = 1800;

const hiddenWindow = () => Services.appShell.hiddenDOMWindow;

async function draw(data: ArrayBuffer | Uint8Array, maxEdge: number): Promise<any> {
  const window = hiddenWindow();
  const bitmap = await window.createImageBitmap(new window.Blob([data]));
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new window.OffscreenCanvas(width, height);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return canvas;
}

async function readCanvas(canvas: any): Promise<RenderedImage> {
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return { data: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height };
}

/** Reads the size of a pasted image and converts it to PNG. */
export async function toPng(data: ArrayBuffer): Promise<RenderedImage> {
  return readCanvas(await draw(data, MAX_EDGE));
}

/**
 * Draws an SVG picture on white. Scripts and links to other files do nothing in
 * it, as in every SVG that a web page shows as an image.
 */
export async function renderSvg(source: string): Promise<RenderedImage> {
  const svg = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
  if (svg.localName !== "svg") throw new Error(`This is not valid SVG. ${svg.textContent?.trim() ?? ""}`);
  const [, , width = 0, height = 0] = (svg.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  if (!(width > 0 && height > 0)) throw new Error("The svg element needs a viewBox with a width and a height.");
  const scale = PICTURE_EDGE / Math.max(width, height);
  const size: [number, number] = [Math.ceil(width * scale), Math.ceil(height * scale)];
  svg.setAttribute("width", String(size[0]));
  svg.setAttribute("height", String(size[1]));

  const window = hiddenWindow();
  const image = new window.Image();
  image.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
  await image.decode();
  const canvas = new window.OffscreenCanvas(...size);
  const context = canvas.getContext("2d");
  context.fillStyle = "white";
  context.fillRect(0, 0, ...size);
  context.drawImage(image, 0, 0, ...size);
  return readCanvas(canvas);
}

/** Makes a smaller copy, in the format that takes less space. */
export async function shrink(data: Uint8Array, maxEdge: number): Promise<Blob> {
  const canvas = await draw(data, maxEdge);
  // PNG is smaller for text and line art, JPEG for photos.
  const png = await canvas.convertToBlob({ type: "image/png" });
  const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  return png.size <= jpeg.size ? png : jpeg;
}

export function encodeImage(data: Uint8Array): EncodedImage {
  return { type: imageType(data), base64: toBase64(data) };
}

/** Finds the type from the first byte of a file. Notes can hold every one of these. */
function imageType(data: Uint8Array): string {
  if (data[0] === 0xff) return "image/jpeg";
  if (data[0] === 0x47) return "image/gif";
  if (data[0] === 0x52) return "image/webp";
  return "image/png";
}

function toBase64(data: Uint8Array): string {
  let binary = "";
  // In slices, because a call cannot take millions of arguments.
  for (let i = 0; i < data.length; i += 0x8000) {
    binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
