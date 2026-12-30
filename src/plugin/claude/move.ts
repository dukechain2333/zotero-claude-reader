// Moves an existing Claude Code session to another folder.

import { dataDir } from "../env.ts";
import { buildControlArgs } from "./args.ts";
import type { Install } from "./install.ts";
import { ClaudeProcess } from "./process.ts";

const TIMEOUT_MS = 30_000;

/**
 * Changes the working directory of a session and moves its transcript along.
 *
 * This is the request that Claude's desktop app sends when you change the folder
 * of a session. It is not part of the documented command line, so callers must
 * handle a failure (see `moveConversation`).
 *
 * Call it only after the user confirmed that they trust `folder`: the request
 * records that confirmation in Claude Code's own list of trusted folders.
 */
export async function moveSession(install: Install, sessionId: string, folder: string): Promise<string> {
  const process = await ClaudeProcess.spawn({
    executable: install.executable,
    extraPath: install.extraPath,
    args: buildControlArgs(sessionId),
    // Not the session's own folder: it may have been deleted.
    cwd: dataDir(),
  });
  const timer = setTimeout(() => process.kill(), TIMEOUT_MS);
  try {
    await process.write({
      type: "control_request",
      request_id: "move",
      request: { subtype: "set_cwd", path: folder, trust_accepted: true, trusted_directory: folder },
    });
    for await (const message of process.messages()) {
      if (message.type !== "control_response" || message.response?.request_id !== "move") continue;
      const reply = message.response.response;
      if (reply?.status === "ok") return reply.cwd ?? folder;
      throw new Error(reply?.message ?? message.response.error ?? "Claude Code refused to move the session.");
    }
    const { stderr } = await process.exited;
    throw new Error(stderr || "Claude Code did not answer the request to move the session.");
  } finally {
    await process.closeInput();
    await process.exited;
    clearTimeout(timer);
  }
}
