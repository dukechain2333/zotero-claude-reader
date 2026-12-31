// Runs the local Claude Code executable and talks to it over stdin and stdout.

import { log } from "../env.ts";
import { buildEnvironment } from "./args.ts";

const { Subprocess } = ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");

export interface SpawnOptions {
  executable: string;
  extraPath: string[];
  args: string[];
  cwd: string;
  apiKey?: string | null;
}

export interface ExitInfo {
  exitCode: number;
  stderr: string;
}

const running = new Set<ClaudeProcess>();

/** Whether Claude is busy with anything, such as an answer, a note or a translation. */
export function isClaudeRunning(): boolean {
  return running.size > 0;
}

/** Stops every process the plugin started. Used when the plugin shuts down. */
export function killAll(): void {
  for (const process of running) process.kill();
}

export class ClaudeProcess {
  readonly exited: Promise<ExitInfo>;
  private proc: any;
  private stderr = "";
  private inputClosed = false;

  static async spawn(options: SpawnOptions): Promise<ClaudeProcess> {
    const proc = await Subprocess.call({
      command: options.executable,
      arguments: options.args,
      environment: buildEnvironment(
        Subprocess.getEnvironment(),
        options.extraPath,
        options.apiKey ?? null,
        Zotero.isWin,
      ),
      workdir: options.cwd,
      stderr: "pipe",
    });
    log(`Started Claude Code (pid ${proc.pid})`);
    return new ClaudeProcess(proc);
  }

  private constructor(proc: any) {
    this.proc = proc;
    running.add(this);
    this.exited = this.watchExit();
  }

  private async watchExit(): Promise<ExitInfo> {
    const readErrors = async () => {
      for (;;) {
        const chunk: string = await this.proc.stderr.readString();
        if (!chunk) return;
        this.stderr = (this.stderr + chunk).slice(-4000);
      }
    };
    await readErrors().catch(() => {});
    const { exitCode } = await this.proc.wait();
    running.delete(this);
    log(`Claude Code (pid ${this.proc.pid}) exited with code ${exitCode}`);
    return { exitCode, stderr: this.stderr.trim() };
  }

  /** Sends one message. Ignored after the input was closed. */
  async write(message: unknown): Promise<void> {
    if (this.inputClosed) return;
    await this.proc.stdin.write(`${JSON.stringify(message)}\n`);
  }

  /** Tells Claude Code that no more messages follow, so it exits when done. */
  async closeInput(): Promise<void> {
    if (this.inputClosed) return;
    this.inputClosed = true;
    await this.proc.stdin.close().catch(() => {});
  }

  /** Every JSON message from stdout, until the process closes it. */
  async *messages(): AsyncGenerator<any> {
    let buffer = "";
    for (;;) {
      const chunk: string = await this.proc.stdout.readString();
      if (!chunk) break;
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const message = parseLine(line);
        if (message) yield message;
      }
    }
    const last = parseLine(buffer);
    if (last) yield last;
  }

  kill(): void {
    this.inputClosed = true;
    this.proc.kill();
  }
}

function parseLine(line: string): any {
  if (!line.trim()) return null;
  try {
    return JSON.parse(line);
  } catch {
    log(`Ignored output that is not JSON: ${line.slice(0, 200)}`);
    return null;
  }
}

/** Claude Code's reply to a control request. */
export interface Reply {
  response?: any;
  error?: string;
}

/**
 * Starts Claude Code only for requests to itself. No model sees them, so they cost
 * nothing. Resolves to the replies in the order of the requests.
 */
export async function sendRequests(
  options: SpawnOptions,
  requests: { subtype: string; [field: string]: unknown }[],
  timeoutMs: number,
): Promise<Reply[]> {
  const process = await ClaudeProcess.spawn(options);
  const timer = setTimeout(() => process.kill(), timeoutMs);
  const replies = new Map<string, Reply>();
  try {
    for (const [index, request] of requests.entries()) {
      // If this fails, Claude Code has stopped already, and `stderr` says why.
      await process.write({ type: "control_request", request_id: `${index}`, request }).catch(() => {});
    }
    for await (const { type, response } of process.messages()) {
      if (type !== "control_response") continue;
      replies.set(response.request_id, response);
      if (replies.size === requests.length) return requests.map((_, index) => replies.get(`${index}`)!);
    }
    const { stderr } = await process.exited;
    throw new Error(stderr || "Claude Code did not answer.");
  } finally {
    await process.closeInput();
    await process.exited;
    clearTimeout(timer);
  }
}

/** Runs a short command and returns its output. */
export async function runCommand(
  options: Omit<SpawnOptions, "cwd" | "apiKey"> & { timeoutMs: number },
): Promise<ExitInfo & { stdout: string }> {
  const proc = await Subprocess.call({
    command: options.executable,
    arguments: options.args,
    environment: buildEnvironment(Subprocess.getEnvironment(), options.extraPath, null, Zotero.isWin),
    stderr: "pipe",
  });
  const readAll = async (pipe: any) => {
    let text = "";
    for (;;) {
      const chunk: string = await pipe.readString();
      if (!chunk) return text;
      text += chunk;
    }
  };
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill();
  }, options.timeoutMs);
  try {
    await proc.stdin.close().catch(() => {});
    const [stdout, stderr, { exitCode }] = await Promise.all([
      readAll(proc.stdout),
      readAll(proc.stderr),
      proc.wait(),
    ]);
    if (timedOut) throw new Error(`${options.executable} did not answer in time.`);
    return { stdout, stderr: stderr.trim(), exitCode };
  } finally {
    clearTimeout(timer);
  }
}
