import assert from "node:assert/strict";
import { test } from "node:test";
import { openInDesktopApp } from "../../src/plugin/claude/desktop.ts";

const SESSION = "0f0e0d0c-0b0a-4908-8706-050403020100";

/** Stands in for the Gecko service that opens links in other apps. Returns the links it is asked to open. */
function fakeProtocolService(appInstalled: boolean): string[] {
  const opened: string[] = [];
  const service = {
    externalProtocolHandlerExists: (scheme: string) => appInstalled && scheme === "claude",
    getProtocolHandlerInfo: () => ({ launchWithURI: (uri: string) => opened.push(uri) }),
  };
  Object.assign(globalThis, {
    Components: {
      classes: { "@mozilla.org/uriloader/external-protocol-service;1": { getService: () => service } },
      interfaces: { nsIHandlerInfo: {} },
    },
    Services: { io: { newURI: (uri: string) => uri } },
  });
  return opened;
}

test("a session opens in the desktop app through its link", () => {
  const opened = fakeProtocolService(true);
  openInDesktopApp(SESSION);
  assert.deepEqual(opened, [`claude://resume?session=${SESSION}`]);
});

test("a missing desktop app is reported", () => {
  const opened = fakeProtocolService(false);
  assert.throws(() => openInDesktopApp(SESSION), /Claude app was not found/);
  assert.deepEqual(opened, []);
});
