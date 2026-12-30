/* global APP_STARTUP, ChromeUtils, Components, Services */

let chrome;
let plugin;

function install() {}

async function startup({ version, rootURI }, reason) {
  // After an update, Zotero would go on with the styles and icons of the old version.
  if (reason !== APP_STARTUP) {
    ChromeUtils.clearResourceCache({ types: ["stylesheet", "image"], target: "chrome" });
  }
  const manager = Components.classes["@mozilla.org/addons/addon-manager-startup;1"].getService(
    Components.interfaces.amIAddonManagerStartup,
  );
  chrome = manager.registerChrome(Services.io.newURI(`${rootURI}manifest.json`), [
    ["content", "claude-reader", `${rootURI}content/`],
  ]);
  const scope = {};
  Services.scriptloader.loadSubScript(`${rootURI}content/plugin.js`, scope);
  plugin = scope.ClaudeReaderPlugin;
  await plugin.startup({ version, rootURI });
}

function onMainWindowLoad({ window }) {
  plugin?.addToWindow(window);
}

function onMainWindowUnload({ window }) {
  plugin?.removeFromWindow(window);
}

function shutdown(_data, reason) {
  // Zotero is quitting: running answers still have to be stopped.
  plugin?.shutdown(reason);
  plugin = undefined;
  chrome?.destruct();
  chrome = undefined;
}

function uninstall() {}
