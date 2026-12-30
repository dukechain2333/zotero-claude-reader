// Runs one question through Claude Code and reports progress.

import type { Credential } from "../../shared/types.ts";
import { log } from "../env.ts";
import { type TurnResult, TurnReducer } from "./events.ts";
import type { Install } from "./install.ts";
import { ClaudeProcess } from "./process.ts";

/** Time Claude Code gets to record a stopped turn before it is killed. */
const STOP_TIMEOUT_MS = 4000;

export interface TurnRequest {
  install: Install;
  args: string[];
  cwd: string;
  credential: Credential;
  apiKey: string | null;
  /** Content blocks in the format of the Claude Messages API. */
  content: unknown[];
  onUpdate(reducer: TurnReducer): void;
}

export class Turn {
  readonly reducer: TurnReducer;
  stopRequested = false;
  private request: TurnRequest;
  private process: ClaudeProcess | null = null;

  constructor(request: TurnRequest) {
    this.request = request;
    this.reducer = new TurnReducer(request.credential);
  }

  async run(): Promise<TurnResult> {
    const { install, args, cwd, apiKey, content, onUpdate } = this.request;
    const process = await ClaudeProcess.spawn({
      executable: install.executable,
      extraPath: install.extraPath,
      args,
      cwd,
      apiKey,
    });
    this.process = process;
    if (this.stopRequested) this.stop();

    // Not awaited: with large images the write only finishes once Claude Code
    // reads it, and it may print output before that.
    process
      .write({ type: "user", message: { role: "user", content }, parent_tool_use_id: null })
      .catch((error) => log(`Could not send the question: ${error}`));

    for await (const message of process.messages()) {
      if (this.reducer.handle(message)) onUpdate(this.reducer);
      if (message.type === "result") await process.closeInput();
    }
    const { exitCode, stderr } = await process.exited;
    return (
      this.reducer.result ?? {
        ok: false,
        error: {
          kind: "unknown",
          message: stderr || `Claude Code exited with code ${exitCode} before it answered.`,
        },
      }
    );
  }

  /** Asks Claude Code to stop. What it has written so far stays in the session. */
  stop(): void {
    this.stopRequested = true;
    const process = this.process;
    if (!process) return;
    process
      .write({ type: "control_request", request_id: "stop", request: { subtype: "interrupt" } })
      .catch(() => {});
    const timer = setTimeout(() => process.kill(), STOP_TIMEOUT_MS);
    void process.exited.then(() => clearTimeout(timer));
  }
}
