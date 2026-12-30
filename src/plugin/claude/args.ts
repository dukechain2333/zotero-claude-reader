// Builds the command line for one turn of `claude -p`.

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
  /** Load the user's CLAUDE.md, skills, plugins, hooks and MCP servers. */
  customizations: boolean;
  /** Needed to resume a session that another credential started. */
  allowAccountSwitch?: boolean;
  /** Hard stop for this turn. Used with an API key only. */
  maxBudgetUSD?: number;
}

/**
 * Options that keep a turn read-only. If the installed Claude Code does not
 * know one of them, the plugin refuses to run rather than run without it.
 */
export const REQUIRED_FLAGS = [
  "--input-format",
  "--output-format",
  "--include-partial-messages",
  "--session-id",
  "--resume",
  "--name",
  "--tools",
  "--allowedTools",
  "--add-dir",
  "--permission-prompts",
  "--restricted",
  "--safe-mode",
  "--strict-mcp-config",
  "--system-prompt",
  "--system-prompt-snapshot",
  "--allow-account-switch",
  "--max-budget-usd",
];

const READ_TOOLS = ["Read", "Grep", "Glob"];
const WEB_TOOLS = ["WebSearch", "WebFetch"];

const STREAMING = [
  "-p",
  "--input-format", "stream-json",
  "--output-format", "stream-json",
  "--verbose",
];

/** Turns off everything that comes from the user's or a project's settings. */
const NO_CUSTOMIZATIONS = ["--safe-mode", "--restricted", "--strict-mcp-config"];

export function buildTurnArgs(options: TurnOptions): string[] {
  const tools = options.webAccess ? [...READ_TOOLS, ...WEB_TOOLS] : READ_TOOLS;
  const args = [
    ...STREAMING,
    "--include-partial-messages",
    options.resume ? "--resume" : "--session-id", options.sessionId,
    "--system-prompt", options.systemPrompt,
    // Do not store the reading prompt in the session. If the user continues the
    // conversation in the Claude app or a terminal, it uses the normal prompt.
    "--system-prompt-snapshot", "off",
    "--tools", tools.join(","),
    // Nobody can answer a permission prompt here, so deny instead of waiting.
    "--permission-prompts", "none",
  ];
  if (options.webAccess) args.push("--allowedTools", WEB_TOOLS.join(","));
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

/** A session process that only answers control requests, such as a folder move. */
export function buildControlArgs(sessionId: string): string[] {
  return [
    ...STREAMING,
    "--resume", sessionId,
    "--tools", "",
    "--permission-prompts", "none",
    ...NO_CUSTOMIZATIONS,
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
  const environment: Record<string, string> = {};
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
