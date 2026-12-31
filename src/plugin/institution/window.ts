// The window in which the user signs in to the library. The plugin never sees
// a password: it only waits until the page of the article appears, and keeps
// what the user opens there if it is a PDF.

import { CONTENT_URL, logError } from "../env.ts";
import type { LibraryAddress } from "./address.ts";
import { type CaughtFile, catchPDFs, delay, readPage } from "./page.ts";
import { judge } from "./page-content.ts";

const WINDOW_URL = `${CONTENT_URL}library-window.xhtml`;
/** Gives the page time to set its last cookies. */
const CLOSE_DELAY_MS = 1200;

const { nsIWebProgress, nsIWebProgressListener } = Components.interfaces;

export interface Visit {
  /** The article through the library. */
  url: string;
  /** The article at the publisher. */
  target: string;
  address: LibraryAddress;
  title: string;
  /** Leaves the window open when the article appears, because the user wants to open the PDF there. */
  stays: boolean;
}

export type VisitResult = { file: CaughtFile } | "arrived" | "closed";

const windows = new Set<any>();

export async function visitLibrary(visit: Visit): Promise<VisitResult> {
  const features = "chrome,resizable,centerscreen,dialog=no,width=1100,height=820";
  const window = Services.ww.openWindow(null, WINDOW_URL, "_blank", features, null);
  windows.add(window);
  await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }));
  const { promise, resolve } = Promise.withResolvers<VisitResult>();
  const element = (id: string) => window.document.getElementById(id);
  const browser = element("page");
  const stopCatching = catchPDFs(browser, (file) => resolve({ file }));

  const updateAddress = () => {
    const { host, spec } = browser.currentURI.schemeIs("about") ? { host: "", spec: "" } : browser.currentURI;
    element("address").textContent = host;
    element("address").title = spec;
    element("back").disabled = !browser.canGoBack;
  };
  const listener = {
    onLocationChange(progress: any): void {
      if (progress.isTopLevel) updateAddress();
    },
    onStateChange(progress: any, _request: any, flags: number): void {
      if (!progress.isTopLevel || !(flags & nsIWebProgressListener.STATE_IS_WINDOW)) return;
      const isLoading = Boolean(flags & nsIWebProgressListener.STATE_START);
      element("bar").toggleAttribute("loading", isLoading);
      if (!isLoading && !visit.stays) checkArrival().catch(logError);
    },
    QueryInterface: ChromeUtils.generateQI(["nsIWebProgressListener", "nsISupportsWeakReference"]),
  };
  const checkArrival = async () => {
    const isThere = async () => (await judge(visit.address, visit.target, await readPage(browser))) === "article";
    if (!(await isThere())) return;
    await delay(CLOSE_DELAY_MS);
    // Some pages only pass through the address of the article on their way to the sign-in.
    if (!window.closed && (await isThere())) resolve("arrived");
  };

  window.document.title = visit.title;
  element("explanation").textContent = visit.stays
    ? "Open the PDF of the article here, and it will be added to Zotero. Sign in if the website asks you to."
    : "Sign in, or do what else the website asks you to. This window closes as soon as the article appears. " +
      "Claude never sees your password.";
  element("back").addEventListener("command", () => browser.goBack());
  element("reload").addEventListener("command", () => browser.reload());
  element("done").hidden = visit.stays;
  element("done").addEventListener("command", () => resolve("arrived"));
  element("external").addEventListener("command", () => Zotero.launchURL(browser.currentURI.spec));
  window.addEventListener("unload", () => resolve("closed"), { once: true });
  browser.addProgressListener(listener, nsIWebProgress.NOTIFY_ALL);
  showNewTabsHere(window, browser);
  browser.loadURI(Services.io.newURI(visit.url), {
    triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
  });
  window.focus();

  try {
    return await promise;
  } finally {
    stopCatching();
    windows.delete(window);
    if (!window.closed) {
      browser.removeProgressListener(listener);
      window.close();
    }
  }
}

/** Publishers often open a PDF in a new tab, and this window has no tabs. */
function showNewTabsHere(window: any, browser: any): void {
  const open = (uri: any, params: any) => {
    if (uri) browser.loadURI(uri, { triggeringPrincipal: params.triggeringPrincipal ?? params });
    return null;
  };
  window.browserDOMWindow = {
    createContentWindow: (uri: any, _params: any, _where: number, _flags: number, principal: any) =>
      open(uri, principal),
    createContentWindowInFrame: (uri: any, params: any) => open(uri, params),
    openURI: (uri: any, _opener: any, _where: number, _flags: number, principal: any) => open(uri, principal),
    openURIInFrame: (uri: any, params: any) => open(uri, params),
    canClose: () => true,
    tabCount: 1,
    QueryInterface: ChromeUtils.generateQI(["nsIBrowserDOMWindow"]),
  };
}

export function closeLibraryWindows(): void {
  for (const window of windows) window.close();
}
