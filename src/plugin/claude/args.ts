// Builds the command lines for `claude -p`.

export interface TurnOptions {
  sessionId: string;
  /** Continue an existing session instead of creating one with this id. */
  resume: boolean;
  /** Session name shown in Claude Code's own lists. */
  title?: string;
  systemPrompt: string;
  model?: string;
  effort?: string;
  /** Folders Claude may read besides the working directory. */
  readableDirs: string[];
  webAccess: boolean;
  /** The plugin's own tools, and the file that says how to reach them. */
  ownTools?: { configPath: string; names: string[] };
  /** Load the user's CLAUDE.md, skills, plugins, hooks and MCP servers. */
  customizations: boolean;
  /** Needed to resume a session that another credential started. */
  allowAccountSwitch?: boolean;
  /** Hard stop for this turn. Used with an API key only. */
  maxBudgetUSD?: number;
}

/**
 * Options that keep Claude away from the user's files and settings. If the
 * installed Claude Code does not know one of them, the plugin refuses to run
 * rather than run without it.
 */
export const REQUIRED_FLAGS = [
  "--input-format",
  "--output-format",
  "--include-partial-messages",
  "--session-id",
  "--resume",
  "--no-session-persistence",
  "--name",
  "--tools",
  "--allowedTools",
  "--add-dir",
  "--permission-prompts",
  "--restricted",
  "--safe-mode",
  "--setting-sources",
  "--disable-slash-commands",
  "--mcp-config",
  "--strict-mcp-config",
  "--system-prompt",
  "--system-prompt-snapshot",
  "--allow-account-switch",
  "--max-budget-usd",
];

const READ_TOOLS = ["Read", "Grep", "Glob"];
const WEB_TOOLS = ["WebSearch", "WebFetch"];
/**
 * Lets Claude Code load the tools of the user's MCP servers when a question
 * needs them. Without it, all of them, often hundreds, are in every request.
 */
const TOOL_SEARCH = "ToolSearch";

const STREAMING = [
  "-p",
  "--input-format", "stream-json",
  "--output-format", "stream-json",
  "--verbose",
];

/** Turns off everything that comes from the user's or a project's settings, but not `--mcp-config`. */
const NO_CUSTOMIZATIONS = ["--setting-sources", "", "--restricted", "--strict-mcp-config", "--disable-slash-commands"];

/** For requests that need no tools at all. */
const NO_TOOLS = ["--tools", "", "--safe-mode", "--restricted", "--strict-mcp-config"];

/** Nobody can answer a permission prompt here, so deny instead of waiting. */
const NO_PROMPTS = ["--permission-prompts", "none"];

/** One question in a conversation, which Claude Code records as a session. */
export function buildTurnArgs(options: TurnOptions): string[] {
  const { ownTools } = options;
  const tools = [
    ...READ_TOOLS,
    ...(options.webAccess ? WEB_TOOLS : []),
    ...(options.customizations ? [TOOL_SEARCH] : []),
  ];
  const allowed = [...(options.webAccess ? WEB_TOOLS : []), ...(ownTools?.names ?? [])];
  const args = [
    ...STREAMING,
    "--include-partial-messages",
    options.resume ? "--resume" : "--session-id", options.sessionId,
    "--system-prompt", options.systemPrompt,
    // Do not store the reading prompt in the session. If the user continues the
    // conversation in the Claude app or a terminal, it uses the normal prompt.
    "--system-prompt-snapshot", "off",
    "--tools", tools.join(","),
    ...NO_PROMPTS,
  ];
  if (allowed.length) args.push("--allowedTools", allowed.join(","));
  if (ownTools) args.push("--mcp-config", ownTools.configPath);
  for (const dir of options.readableDirs) args.push("--add-dir", dir);
  if (!options.customizations) args.push(...NO_CUSTOMIZATIONS);
  if (options.title) args.push("--name", options.title);
  if (options.model) args.push("--model", options.model);
  if (options.effort) args.push("--effort", options.effort);
  if (options.resume && options.allowAccountSwitch) args.push("--allow-account-switch");
  if (options.maxBudgetUSD !== undefined) {
    args.push("--max-budget-usd", options.maxBudgetUSD.toFixed(2));
  }
  return args;
}

/** A request for one piece of text, of which Claude Code keeps no record. */
export function buildOneShotArgs(options: {
  systemPrompt: string;
  model: string;
  effort: string;
  maxBudgetUSD?: number;
}): string[] {
  const args = [
    ...STREAMING,
    "--include-partial-messages",
    "--no-session-persistence",
    "--system-prompt", options.systemPrompt,
    ...NO_TOOLS,
    ...NO_PROMPTS,
  ];
  if (options.model) args.push("--model", options.model);
  if (options.effort) args.push("--effort", options.effort);
  if (options.maxBudgetUSD !== undefined) args.push("--max-budget-usd", options.maxBudgetUSD.toFixed(2));
  return args;
}

/** A session process that only answers control requests, such as a folder move. */
export function buildControlArgs(sessionId: string): string[] {
  return [...STREAMING, "--resume", sessionId, ...NO_TOOLS, ...NO_PROMPTS];
}

/**
 * A process that only says which models there are. The user's settings can change
 * that, so it loads them if the questions do, but not their hooks and MCP servers.
 * The chat works without the answer, so these flags are not among the required ones.
 */
export function buildModelListArgs(customizations: boolean): string[] {
  return [
    ...STREAMING,
    "--no-session-persistence",
    ...(customizations ? ["--strict-mcp-config", "--settings", '{"disableAllHooks":true}'] : NO_CUSTOMIZATIONS),
  ];
}

const KEPT_VARIABLES = new Set([
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_CODE_GIT_BASH_PATH",
  "CLAUDE_CODE_CLIENT_CERT",
  "CLAUDE_CODE_CLIENT_KEY",
  "CLAUDE_CODE_CLIENT_KEY_PASSPHRASE",
]);

/**
 * Environment for a Claude Code process.
 *
 * In print mode Claude Code prefers an API key from the environment over the
 * subscription login. Dropping inherited credentials makes sure a turn is billed
 * the way the user chose in the plugin, whatever their shell exports.
 */
export function buildEnvironment(
  inherited: Record<string, string>,
  extraPath: string[],
  apiKey: string | null,
  isWindows: boolean,
): Record<string, string> {
  const environment: Record<string, string> = {
    // An answer does not have to wait until all MCP servers of the user have
    // started. Claude Code still waits for the one of the plugin.
    CLAUDE_CODE_MCP_STARTUP_WAIT_MS: "0",
  };
  let pathName = "PATH";
  for (const [name, value] of Object.entries(inherited)) {
    if (/^(ANTHROPIC|CLAUDE)/i.test(name) && !KEPT_VARIABLES.has(name)) continue;
    if (name.toUpperCase() === "PATH") pathName = name;
    environment[name] = value;
  }
  const separator = isWindows ? ";" : ":";
  const path = [...extraPath, ...(environment[pathName] ?? "").split(separator)];
  environment[pathName] = [...new Set(path.filter(Boolean))].join(separator);
  if (apiKey) environment["ANTHROPIC_API_KEY"] = apiKey;
  return environment;
}
