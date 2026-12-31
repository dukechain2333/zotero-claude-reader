// Moves an existing Claude Code session to another folder.

import { dataDir } from "../env.ts";
import { buildControlArgs } from "./args.ts";
import type { Install } from "./install.ts";
import { sendRequests } from "./process.ts";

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
  const [reply] = await sendRequests(
    {
      executable: install.executable,
      extraPath: install.extraPath,
      args: buildControlArgs(sessionId),
      // Not the session's own folder: it may have been deleted.
      cwd: dataDir(),
    },
    [{ subtype: "set_cwd", path: folder, trust_accepted: true, trusted_directory: folder }],
    TIMEOUT_MS,
  );
  const { response, error } = reply!;
  if (response?.status === "ok") return response.cwd ?? folder;
  throw new Error(response?.message ?? error ?? "Claude Code refused to move the session.");
}
