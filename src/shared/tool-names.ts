/** Claude Code's name for the plugin's tool server, and the start of the name of every tool in it. */
export const SERVER_NAME = "claude-reader";

/** How Claude Code calls one of the plugin's own tools. */
export const toolId = (name: string) => `mcp__${SERVER_NAME}__${name}`;
