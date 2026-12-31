import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildControlArgs,
  buildEnvironment,
  buildModelListArgs,
  buildOneShotArgs,
  buildTurnArgs,
  REQUIRED_FLAGS,
  type TurnOptions,
} from "../../src/plugin/claude/args.ts";

const OPTIONS: TurnOptions = {
  sessionId: "11111111-2222-4333-8444-555555555555",
  resume: false,
  systemPrompt: "Help with reading.",
  readableDirs: ["/data/text"],
  webAccess: false,
  customizations: false,
};

/** The value that follows a flag. */
const valueOf = (args: string[], flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);

test("a turn can only read, and ignores the user's settings by default", () => {
  const args = buildTurnArgs(OPTIONS);
  assert.equal(valueOf(args, "--tools"), "Read,Grep,Glob");
  assert.equal(valueOf(args, "--permission-prompts"), "none");
  assert.equal(valueOf(args, "--add-dir"), "/data/text");
  for (const flag of ["--restricted", "--strict-mcp-config", "--disable-slash-commands"]) {
    assert.ok(args.includes(flag), flag);
  }
  assert.equal(valueOf(args, "--setting-sources"), "");
  assert.ok(!args.includes("--allowedTools"));
  assert.ok(!args.includes("--mcp-config"));
});

test("web access adds the two web tools and nothing else", () => {
  const args = buildTurnArgs({ ...OPTIONS, webAccess: true });
  assert.equal(valueOf(args, "--tools"), "Read,Grep,Glob,WebSearch,WebFetch");
  assert.equal(valueOf(args, "--allowedTools"), "WebSearch,WebFetch");
});

test("the plugin's own tools are allowed one by one", () => {
  const ownTools = { configPath: "/data/run/1.json", names: ["mcp__claude-reader__save_note"] };
  const args = buildTurnArgs({ ...OPTIONS, webAccess: true, ownTools });
  assert.equal(valueOf(args, "--mcp-config"), "/data/run/1.json");
  assert.equal(valueOf(args, "--allowedTools"), "WebSearch,WebFetch,mcp__claude-reader__save_note");
  assert.equal(valueOf(args, "--tools"), "Read,Grep,Glob,WebSearch,WebFetch");
  assert.ok(!args.includes("--safe-mode"), "safe mode would switch the plugin's tools off");
});

test("customizations only add the search for the user's MCP tools", () => {
  const args = buildTurnArgs({ ...OPTIONS, customizations: true });
  assert.ok(!args.includes("--setting-sources"));
  assert.equal(valueOf(args, "--tools"), "Read,Grep,Glob,ToolSearch");
  assert.equal(valueOf(args, "--permission-prompts"), "none");
});

test("the first turn creates the session and later turns resume it", () => {
  const first = buildTurnArgs({ ...OPTIONS, allowAccountSwitch: true });
  assert.equal(valueOf(first, "--session-id"), OPTIONS.sessionId);
  assert.ok(!first.includes("--resume"));
  assert.ok(!first.includes("--allow-account-switch"), "a new session has no earlier account");

  const later = buildTurnArgs({ ...OPTIONS, resume: true, allowAccountSwitch: true });
  assert.equal(valueOf(later, "--resume"), OPTIONS.sessionId);
  assert.ok(!later.includes("--session-id"));
  assert.ok(later.includes("--allow-account-switch"));
});

test("optional settings are only passed on when they are set", () => {
  const bare = buildTurnArgs({ ...OPTIONS, title: "", model: "", effort: "" });
  for (const flag of ["--name", "--model", "--effort", "--max-budget-usd"]) assert.ok(!bare.includes(flag), flag);
  const args = buildTurnArgs({ ...OPTIONS, title: "Stein 1956: Risk", model: "opus", effort: "high", maxBudgetUSD: 1.239 });
  assert.equal(valueOf(args, "--name"), "Stein 1956: Risk");
  assert.equal(valueOf(args, "--model"), "opus");
  assert.equal(valueOf(args, "--effort"), "high");
  assert.equal(valueOf(args, "--max-budget-usd"), "1.24");
});

test("every flag in use is checked before the first turn", () => {
  const everything = [
    ...buildTurnArgs({
      ...OPTIONS,
      resume: true,
      webAccess: true,
      title: "Title",
      allowAccountSwitch: true,
      maxBudgetUSD: 1,
      ownTools: { configPath: "/data/run/1.json", names: ["mcp__claude-reader__save_note"] },
    }),
    ...buildTurnArgs(OPTIONS),
    ...buildOneShotArgs({ systemPrompt: "Translate.", model: "", effort: "" }),
    ...buildControlArgs(OPTIONS.sessionId),
  ];
  const flags = new Set(everything.filter((arg) => arg.startsWith("--") && arg !== "--verbose"));
  assert.deepEqual([...flags].sort(), REQUIRED_FLAGS.toSorted());
});

test("a request for one piece of text has no tools and leaves no session", () => {
  const args = buildOneShotArgs({ systemPrompt: "Translate.", model: "sonnet", effort: "low", maxBudgetUSD: 2 });
  assert.equal(valueOf(args, "--tools"), "");
  for (const flag of ["--safe-mode", "--no-session-persistence"]) assert.ok(args.includes(flag), flag);
  assert.equal(valueOf(args, "--model"), "sonnet");
  assert.equal(valueOf(args, "--effort"), "low");
  assert.equal(valueOf(args, "--max-budget-usd"), "2.00");
});

test("asking for the models runs nothing of the user, but respects their settings if questions do", () => {
  const args = buildModelListArgs(false);
  assert.equal(valueOf(args, "--setting-sources"), "");
  assert.ok(!args.includes("--settings"));

  const withSettings = buildModelListArgs(true);
  assert.ok(!withSettings.includes("--setting-sources"));
  assert.deepEqual(JSON.parse(valueOf(withSettings, "--settings")!), { disableAllHooks: true });
  for (const list of [args, withSettings]) {
    for (const flag of ["--strict-mcp-config", "--no-session-persistence"]) assert.ok(list.includes(flag), flag);
  }
});

test("a control process has no tools", () => {
  const args = buildControlArgs(OPTIONS.sessionId);
  assert.equal(valueOf(args, "--tools"), "");
  assert.ok(args.includes("--safe-mode"));
});

test("credentials from the shell never reach Claude Code", () => {
  const inherited = {
    HOME: "/home/reader",
    PATH: "/usr/bin",
    ANTHROPIC_API_KEY: "from-shell",
    ANTHROPIC_BASE_URL: "https://proxy.example",
    CLAUDE_CODE_OAUTH_TOKEN: "from-shell",
    CLAUDE_CODE_USE_BEDROCK: "1",
    CLAUDE_CONFIG_DIR: "/home/reader/claude",
  };
  assert.deepEqual(buildEnvironment(inherited, [], null, false), {
    HOME: "/home/reader",
    PATH: "/usr/bin",
    CLAUDE_CONFIG_DIR: "/home/reader/claude",
    CLAUDE_CODE_MCP_STARTUP_WAIT_MS: "0",
  });
  assert.equal(buildEnvironment(inherited, [], "saved-key", false)["ANTHROPIC_API_KEY"], "saved-key");
});

test("extra folders come first in PATH, without duplicates", () => {
  const unix = buildEnvironment({ PATH: "/usr/bin:/opt/bin" }, ["/opt/bin", "/home/bin"], null, false);
  assert.equal(unix["PATH"], "/opt/bin:/home/bin:/usr/bin");
  const windows = buildEnvironment({ Path: "C:\\Windows" }, ["C:\\bin"], null, true);
  assert.equal(windows["Path"], "C:\\bin;C:\\Windows");
  assert.ok(!("PATH" in windows));
});
