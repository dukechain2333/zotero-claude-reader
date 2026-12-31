// Lets Claude Code reach the tools that the plugin offers. The server only
// takes requests from this computer, and only with the secret of an answer that
// is being written. Without a running answer, no secret is valid.

import { dataDir, log, logError, newId } from "../env.ts";
import { SERVER_NAME } from "../../shared/tool-names.ts";
import { answer, type Tool } from "./mcp-protocol.ts";

const { HttpServer } = ChromeUtils.importESModule("chrome://remote/content/server/httpd.sys.mjs");
const { NetUtil } = ChromeUtils.importESModule("resource://gre/modules/NetUtil.sys.mjs");

const PATH = "/mcp";
const FOLDER = "run";
const TOOL_TIMEOUT_MS = 3600_000;

let server: Promise<any> | null = null;
/** The tools of each running answer, by its secret. */
const offers = new Map<string, Tool[]>();

export interface ToolOffer {
  names: string[];
  /** File that tells Claude Code how to reach the tools. */
  configPath: string;
  end(): Promise<void>;
}

async function start(): Promise<any> {
  // Files can be left over from a crash.
  await IOUtils.remove(dataDir(FOLDER), { recursive: true, ignoreAbsent: true });
  await IOUtils.makeDirectory(dataDir(FOLDER), { createAncestors: true, permissions: 0o700 });
  const started = new HttpServer();
  started.registerPathHandler(PATH, handle);
  // On the loopback interface, at any free port.
  started.start(-1);
  log(`Tools are at port ${started.identity.primaryPort}`);
  return started;
}

/** Offers tools to one Claude Code process, until `end` is called. */
export async function offerTools(tools: Tool[]): Promise<ToolOffer> {
  server ??= start().catch((error) => {
    server = null;
    throw error;
  });
  const { identity } = await server;
  const secret = newId() + newId();
  const configPath = dataDir(FOLDER, `${newId()}.json`);
  await IOUtils.writeJSON(configPath, {
    mcpServers: {
      [SERVER_NAME]: {
        type: "http",
        url: `http://127.0.0.1:${identity.primaryPort}${PATH}`,
        headers: { Authorization: `Bearer ${secret}` },
        // Have these tools from the start, not only after a search for tools.
        alwaysLoad: true,
        // Some of them wait for the user, or for the website of a library.
        timeout: TOOL_TIMEOUT_MS,
      },
    },
  });
  // Not on the command line, which every program on the computer can read.
  await IOUtils.setPermissions(configPath, 0o600);
  offers.set(secret, tools);
  return {
    names: tools.map(({ name }) => name),
    configPath,
    end: async () => {
      offers.delete(secret);
      await IOUtils.remove(configPath, { ignoreAbsent: true });
    },
  };
}

export function stopToolServer(): void {
  offers.clear();
  server?.then((started) => started.stop()).catch(logError);
  server = null;
}

function handle(request: any, response: any): void {
  response.processAsync();
  respond(request, response)
    .catch((error) => {
      logError(error);
      response.setStatusLine("1.1", 500, "Internal Server Error");
    })
    .finally(() => response.finish());
}

async function respond(request: any, response: any): Promise<void> {
  const header = (name: string): string => (request.hasHeader(name) ? request.getHeader(name) : "");
  const tools = offers.get(header("Authorization").replace(/^Bearer /, ""));
  // Only web pages send an origin.
  if (!tools || header("Origin")) return response.setStatusLine("1.1", 403, "Forbidden");
  if (request.method !== "POST") return response.setStatusLine("1.1", 405, "Method Not Allowed");

  const stream = request.bodyInputStream;
  const bytes: string = NetUtil.readInputStreamToString(stream, stream.available());
  const body = new TextDecoder().decode(Uint8Array.from(bytes, (character) => character.charCodeAt(0)));
  const result = await answer(JSON.parse(body), tools);
  if (!result) return response.setStatusLine("1.1", 202, "Accepted");
  response.setStatusLine("1.1", 200, "OK");
  response.setHeader("Content-Type", "application/json", false);
  // The server module writes bytes, so everything beyond ASCII has to be escaped.
  response.write(
    JSON.stringify(result).replace(/[\u0080-\uffff]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`),
  );
}
