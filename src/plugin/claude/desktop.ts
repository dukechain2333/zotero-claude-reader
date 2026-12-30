// Hands sessions over to Claude's desktop app.

const SCHEME = "claude";

/**
 * Opens a session in the desktop app, with the link that `claude --desktop --resume` opens.
 * The command itself cannot be used here, because it only runs in a terminal.
 */
export function openInDesktopApp(sessionId: string): void {
  const { classes, interfaces } = Components;
  const protocols = classes["@mozilla.org/uriloader/external-protocol-service;1"].getService(
    interfaces.nsIExternalProtocolService,
  );
  if (!protocols.externalProtocolHandlerExists(SCHEME)) {
    throw new Error("The Claude app was not found on this computer. Install it from https://claude.com/download.");
  }
  // Zotero.launchURL would first ask which app should open the link.
  const handler = protocols.getProtocolHandlerInfo(SCHEME);
  handler.preferredAction = interfaces.nsIHandlerInfo.useSystemDefault;
  handler.launchWithURI(Services.io.newURI(`${SCHEME}://resume?session=${sessionId}`), null);
}
