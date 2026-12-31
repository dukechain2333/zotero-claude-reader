// The part of the Model Context Protocol that a server with nothing but tools
// needs. Pure functions, covered by unit tests. mcp-server.ts does the networking.

import { SERVER_NAME } from "../../shared/tool-names.ts";

export interface ToolResult {
  text: string;
  image?: { type: string; base64: string };
}

export interface Tool {
  name: string;
  description: string;
  /** JSON schema of the input. */
  inputSchema: { properties?: object; [keyword: string]: unknown };
  /** Set if the tool changes nothing, so that Claude Code can use several at the same time. */
  isReadOnly?: boolean;
  /** Longest result in characters, if it can be longer than Claude Code allows by default. */
  maxResultLength?: number;
  /** Called with the id that Claude Code gives to this use of the tool. Errors go to Claude. */
  run(input: any, useId: string): Promise<ToolResult>;
}

interface Request {
  /** Missing for notifications, which get no answer. */
  id?: string | number;
  method?: string;
  params?: any;
}

/** Answers one message. Returns null if there is nothing to say. */
export async function answer({ id, method, params }: Request, tools: Tool[]): Promise<object | null> {
  if (id === undefined) return null;
  const reply = (result: object) => ({ jsonrpc: "2.0", id, result });
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, version: "1" },
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: tools.map(describe) });
    case "tools/call":
      return reply(await call(tools, params));
    default:
      return { jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown method: ${method}` } };
  }
}

function describe({ name, description, inputSchema, isReadOnly = false, maxResultLength }: Tool): object {
  return {
    name,
    description,
    inputSchema,
    annotations: { readOnlyHint: isReadOnly },
    _meta: {
      // Claude should know these tools without having to search for them.
      "anthropic/alwaysLoad": true,
      ...(maxResultLength ? { "anthropic/maxResultSizeChars": maxResultLength } : {}),
    },
  };
}

/** Without this, a search with a condition that does not exist would seem to have worked. */
function checkNames(input: object, { inputSchema: { properties = {} } }: Tool): void {
  const unknown = Object.keys(input).filter((name) => !Object.hasOwn(properties, name));
  if (!unknown.length) return;
  const known = Object.keys(properties).join(", ") || "nothing";
  throw new Error(`Unknown input: ${unknown.join(", ")}. This tool takes: ${known}.`);
}

async function call(tools: Tool[], params: any): Promise<object> {
  const tool = tools.find(({ name }) => name === params?.name);
  try {
    if (!tool) throw new Error(`There is no tool called ${params?.name}.`);
    const input = params.arguments ?? {};
    checkNames(input, tool);
    const { text, image } = await tool.run(input, String(params._meta?.["claudecode/toolUseId"] ?? ""));
    const content: object[] = [{ type: "text", text }];
    if (image) content.push({ type: "image", data: image.base64, mimeType: image.type });
    return { content };
  } catch (error) {
    return { content: [{ type: "text", text: String((error as any)?.message ?? error) }], isError: true };
  }
}
