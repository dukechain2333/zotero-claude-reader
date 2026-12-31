// Turns Claude Code's stream-json output into the state of one answer.

import type { Block, Credential, ErrorKind, TurnError, UsageWindow } from "../../shared/types.ts";
import { toolId } from "../../shared/tool-names.ts";

/** Loosely typed on purpose: unknown events and fields must never break a turn. */
type Json = any;

export interface TurnResult {
  ok: boolean;
  /** Running total for the whole session, as reported by Claude Code. */
  totalCostUSD?: number;
  error?: TurnError;
}

export interface PlanLimits {
  fiveHour?: UsageWindow;
  sevenDay?: UsageWindow;
  /** Set when the plan refuses requests. Milliseconds since the epoch. */
  blockedUntil?: number;
}

/** Why Claude Code sends a request again. */
const RETRY_REASONS: Record<string, string> = {
  rate_limit: "Rate limit reached",
  overloaded: "Claude is overloaded",
};

const ERROR_KINDS: Record<string, ErrorKind> = {
  billing_error: "billing",
  rate_limit: "rate-limit",
  model_not_found: "model",
};

export class TurnReducer {
  blocks: Block[] = [];
  activity = "Starting Claude Code…";
  model?: string;
  /** The version of Claude Code. */
  version?: string;
  limits?: PlanLimits;
  result?: TurnResult;
  /** True once Claude has produced anything the user can see. */
  hasOutput = false;

  /** Text of the block that is still streaming. */
  private draft = "";
  private failure: { code?: string; text: string } | null = null;
  private credential: Credential;

  constructor(credential: Credential) {
    this.credential = credential;
  }

  /** The answer so far, including text that is still streaming. */
  visibleBlocks(): Block[] {
    return this.draft ? [...this.blocks, { type: "text", text: this.draft }] : this.blocks;
  }

  /** Applies one event. Returns true if something visible changed. */
  handle(event: Json): boolean {
    // Output of subagents is not part of the answer.
    if (event?.parent_tool_use_id) return false;
    switch (event?.type) {
      case "system":
        return this.handleSystem(event);
      case "stream_event":
        return this.handleStream(event.event);
      case "assistant":
        return this.handleAssistant(event);
      case "user":
        return this.handleToolResults(event);
      case "rate_limit_event":
        return this.handleLimits(event.rate_limit_info);
      case "result":
        this.finish(event);
        return true;
      default:
        return false;
    }
  }

  private setActivity(activity: string): boolean {
    if (this.activity === activity) return false;
    this.activity = activity;
    return true;
  }

  private handleSystem(event: Json): boolean {
    switch (event.subtype) {
      case "init":
        this.model = event.model;
        this.version = event.claude_code_version;
        return this.setActivity("Thinking…");
      case "api_retry": {
        const reset = event.usage_limit?.resets_at;
        return this.setActivity(
          reset
            ? `Waiting for the usage limit to reset at ${formatTime(reset * 1000)}…`
            : `${RETRY_REASONS[event.error] ?? "Connection problem"}, retrying (${event.attempt}/${event.max_retries})…`,
        );
      }
      default:
        return false;
    }
  }

  private handleStream(event: Json): boolean {
    switch (event?.type) {
      case "message_start": {
        // A request that failed halfway is sent again from the start.
        const hadDraft = this.draft !== "";
        this.draft = "";
        return hadDraft;
      }
      case "content_block_start":
        if (event.content_block?.type === "thinking") return this.setActivity("Thinking…");
        if (event.content_block?.type === "text") return this.setActivity("Writing…");
        // Claude writes the whole note or picture before it uses the tool.
        if (event.content_block?.type === "tool_use") {
          return this.setActivity(TOOL_ACTIVITIES[event.content_block.name] ?? "Looking it up…");
        }
        return false;
      case "content_block_delta":
        if (event.delta?.type !== "text_delta") return false;
        this.draft += event.delta.text;
        this.hasOutput = true;
        return true;
      default:
        return false;
    }
  }

  private handleAssistant(event: Json): boolean {
    const content: Json[] = event.message?.content ?? [];
    if (event.message?.model === "<synthetic>") {
      // Claude Code reports API errors as a message that no model wrote.
      this.failure = {
        code: event.error,
        text: content.map((block) => block.text ?? "").join("\n").trim(),
      };
      return false;
    }
    for (const block of content) {
      if (block.type === "text" && block.text) {
        this.draft = "";
        this.blocks = [...this.blocks, { type: "text", text: block.text }];
        this.hasOutput = true;
      } else if (block.type === "tool_use") {
        this.blocks = [
          ...this.blocks,
          { type: "tool", id: block.id, name: block.name, detail: describeTool(block), state: "running" },
        ];
        this.hasOutput = true;
      }
    }
    return true;
  }

  private handleToolResults(event: Json): boolean {
    const content = event.message?.content;
    if (!Array.isArray(content)) return false;
    const results = new Map<string, boolean>();
    for (const block of content) {
      if (block?.type === "tool_result") results.set(block.tool_use_id, block.is_error === true);
    }
    if (!results.size) return false;
    this.blocks = this.blocks.map((block) =>
      block.type === "tool" && results.has(block.id)
        ? { ...block, state: results.get(block.id) ? "failed" : "done" }
        : block,
    );
    this.setActivity("Thinking…");
    return true;
  }

  private handleLimits(info: Json): boolean {
    if (!info) return false;
    const window = (value: Json): UsageWindow | undefined =>
      typeof value?.utilization === "number"
        ? { utilization: value.utilization, resetsAt: (value.resetsAt ?? 0) * 1000 }
        : undefined;
    this.limits = {
      fiveHour: window(info.unifiedWindows?.five_hour),
      sevenDay: window(info.unifiedWindows?.seven_day),
      blockedUntil: info.status === "rejected" && info.resetsAt ? info.resetsAt * 1000 : undefined,
    };
    return true;
  }

  private finish(event: Json): void {
    const totalCostUSD =
      typeof event.total_cost_usd === "number" ? event.total_cost_usd : undefined;
    // `subtype` can be "success" for a turn that ended in an API error.
    if (!event.is_error && event.subtype === "success") {
      this.result = { ok: true, totalCostUSD };
      return;
    }
    const text =
      this.failure?.text ||
      (Array.isArray(event.errors) ? event.errors.join("\n") : "") ||
      (typeof event.result === "string" ? event.result : "") ||
      "Claude Code stopped without an answer.";
    this.result = {
      ok: false,
      totalCostUSD,
      error: describeFailure(this.failure?.code, event.subtype, text, this.credential),
    };
  }
}

function describeFailure(
  code: string | undefined,
  subtype: string | undefined,
  text: string,
  credential: Credential,
): TurnError {
  if (/No conversation found with session ID/i.test(text)) {
    return { kind: "session-missing", message: text };
  }
  if (subtype === "error_max_budget_usd") {
    return { kind: "budget", message: "This answer reached your monthly API budget and was cut off." };
  }
  if (code === "authentication_failed" || code === "oauth_org_not_allowed") {
    return { kind: credential === "api" ? "invalid-key" : "signed-out", message: text };
  }
  return { kind: ERROR_KINDS[code ?? ""] ?? "unknown", message: text };
}

const LOOKING = "Looking through your library…";
const CHANGING = "Working on your library…";

/** What Claude is doing while it prepares and uses one of the plugin's own tools. */
const TOOL_ACTIVITIES: Record<string, string> = Object.fromEntries(
  Object.entries({
    read_notes: "Reading your notes…",
    save_note: "Writing a note…",
    save_picture: "Drawing a picture…",
    browse_library: LOOKING,
    search_library: LOOKING,
    get_items: LOOKING,
    find_duplicates: LOOKING,
    read_paper: "Reading…",
    export_items: "Exporting…",
    update_items: CHANGING,
    edit_collections: CHANGING,
    edit_tags: CHANGING,
    trash_items: CHANGING,
    merge_items: CHANGING,
    rename_files: CHANGING,
    copy_items: CHANGING,
    identify_files: "Finding out what the files are…",
    search_papers: "Searching for papers…",
    related_papers: "Searching for papers…",
    show_papers: "Looking up the papers…",
    add_papers: "Adding papers…",
    get_pdfs: "Looking for PDFs…",
    open_library_site: "Looking in your university's library…",
  }).map(([name, activity]) => [toolId(name), activity]),
);

/** A short description of a tool call, such as the file that Claude reads. */
function describeTool(block: Json): string {
  const input = block.input ?? {};
  const file = (path: unknown) => String(path ?? "").split(/[\\/]/).pop() ?? "";
  switch (block.name) {
    case "Read":
      return file(input.file_path);
    case "Grep":
    case "Glob":
      return String(input.pattern ?? "");
    case "WebSearch":
      return String(input.query ?? "");
    case "WebFetch":
      return String(input.url ?? "");
    case toolId("save_note"):
    case toolId("save_picture"):
      return String(input.title ?? "");
    default:
      return "";
  }
}

function formatTime(time: number): string {
  return new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
