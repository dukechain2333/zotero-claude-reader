import assert from "node:assert/strict";
import { test } from "node:test";
import { prefs } from "../../src/plugin/prefs.ts";

function choose(settings: Record<string, boolean>): void {
  const get = (name: string) => settings[name.replace("extensions.claude-reader.", "")];
  Object.assign(globalThis, { Zotero: { Prefs: { get } } });
}

test("Claude only looks for papers when it has access to the library", () => {
  choose({ libraryTools: true, papers: true });
  assert.equal(prefs.findPapers, true);
  choose({ libraryTools: false, papers: true });
  assert.equal(prefs.findPapers, false);
  choose({ libraryTools: true, papers: false });
  assert.equal(prefs.findPapers, false);
});
