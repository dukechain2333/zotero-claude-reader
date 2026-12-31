import assert from "node:assert/strict";
import { test } from "node:test";
import { TurnReducer } from "../../src/plugin/claude/events.ts";
import type { Credential } from "../../src/shared/types.ts";

const init = { type: "system", subtype: "init", model: "claude-haiku-5-5", claude_code_version: "2.1.358" };
const stream = (event: object) => ({ type: "stream_event", event });
const delta = (text: string) => stream({ type: "content_block_delta", delta: { type: "text_delta", text } });
const assistant = (...content: object[]) => ({ type: "assistant", message: { model: "claude-haiku-5-5", content } });
const text = (value: string) => ({ type: "text", text: value });
const success = { type: "result", subtype: "success", is_error: false, total_cost_usd: 0.02 };

/** How Claude Code reports an API error: a message that no model wrote, then a failed result. */
const apiError = (error: string, message: string) => [
  { type: "assistant", error, message: { model: "<synthetic>", content: [text(message)] } },
  { type: "result", subtype: "success", is_error: true, result: message, total_cost_usd: 0 },
];

function reduce(events: object[], credential: Credential = "subscription"): TurnReducer {
  const reducer = new TurnReducer(credential);
  for (const event of events) reducer.handle(event);
  return reducer;
}

test("streamed text is visible before the message is complete", () => {
  const reducer = reduce([init, delta("Hello "), delta("world")]);
  assert.deepEqual(reducer.visibleBlocks(), [text("Hello world")]);
  assert.deepEqual(reducer.blocks, []);
  assert.equal(reducer.model, "claude-haiku-5-5");
  assert.equal(reducer.version, "2.1.358");
  assert.equal(reducer.hasOutput, true);
});

test("the finished message replaces its stream", () => {
  const reducer = reduce([init, delta("Hello wor"), assistant(text("Hello world")), success]);
  assert.deepEqual(reducer.visibleBlocks(), [text("Hello world")]);
  assert.deepEqual(reducer.result, { ok: true, totalCostUSD: 0.02 });
});

test("a request that is sent again starts its text over", () => {
  const start = stream({ type: "message_start" });
  assert.deepEqual(reduce([start, delta("Half an ans"), start, delta("An")]).visibleBlocks(), [text("An")]);
});

test("tool calls show what they read and how they ended", () => {
  const call = (id: string, name: string, input: object) => ({ type: "tool_use", id, name, input });
  const answer = (tool_use_id: string, is_error: boolean) => ({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id, is_error }] },
  });
  const reducer = reduce([
    assistant(call("1", "Read", { file_path: "/data/text/ABCD.txt" })),
    assistant(call("2", "Grep", { pattern: "minimax" })),
    answer("1", false),
  ]);
  assert.deepEqual(reducer.blocks, [
    { type: "tool", id: "1", name: "Read", detail: "ABCD.txt", state: "done" },
    { type: "tool", id: "2", name: "Grep", detail: "minimax", state: "running" },
  ]);
  reducer.handle(answer("2", true));
  assert.equal(reducer.blocks[1]!.type === "tool" && reducer.blocks[1]!.state, "failed");
});

test("events that do not belong to the answer change nothing", () => {
  const reducer = new TurnReducer("subscription");
  for (const event of [
    null,
    {},
    { type: "something_new", data: 1 },
    { type: "system", subtype: "something_new" },
    { ...assistant(text("from a subagent")), parent_tool_use_id: "1" },
    { type: "user", message: { content: "plain text" } },
  ]) {
    assert.equal(reducer.handle(event), false);
  }
  assert.deepEqual(reducer.visibleBlocks(), []);
});

test("API errors are recognized", () => {
  const kind = (credential: Credential, error: string) => reduce(apiError(error, "No."), credential).result!.error;
  assert.deepEqual(kind("api", "billing_error"), { kind: "billing", message: "No." });
  assert.equal(kind("subscription", "rate_limit")!.kind, "rate-limit");
  assert.equal(kind("subscription", "model_not_found")!.kind, "model");
  assert.equal(kind("subscription", "server_error")!.kind, "unknown");
  assert.equal(kind("api", "authentication_failed")!.kind, "invalid-key");
  assert.equal(kind("subscription", "authentication_failed")!.kind, "signed-out");
});

test("an error message is not output from Claude", () => {
  const reducer = reduce([init, ...apiError("billing_error", "Credit balance is too low")]);
  assert.equal(reducer.hasOutput, false);
  assert.deepEqual(reducer.visibleBlocks(), []);
});

test("other ways for a turn to end", () => {
  const missing = {
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
    errors: ["No conversation found with session ID: 1"],
  };
  assert.equal(reduce([missing]).result!.error!.kind, "session-missing");
  const budget = { type: "result", subtype: "error_max_budget_usd", is_error: true, total_cost_usd: 0.5 };
  const { result } = reduce([budget], "api");
  assert.equal(result!.error!.kind, "budget");
  assert.equal(result!.totalCostUSD, 0.5);
  assert.ok(reduce([{ type: "result", subtype: "new_reason", is_error: true }]).result!.error!.message);
});

test("plan limits are converted to milliseconds", () => {
  const info = (status: string) => ({
    type: "rate_limit_event",
    rate_limit_info: {
      status,
      resetsAt: 2000,
      unifiedWindows: { five_hour: { utilization: 0.42, resetsAt: 2000 }, seven_day: { utilization: 0.1, resetsAt: 9000 } },
    },
  });
  assert.deepEqual(reduce([info("allowed")]).limits, {
    fiveHour: { utilization: 0.42, resetsAt: 2_000_000 },
    sevenDay: { utilization: 0.1, resetsAt: 9_000_000 },
    blockedUntil: undefined,
  });
  assert.equal(reduce([info("rejected")]).limits!.blockedUntil, 2_000_000);
});

test("retries say why", () => {
  const retry = (error: string) => ({ type: "system", subtype: "api_retry", error, attempt: 2, max_retries: 10 });
  assert.equal(reduce([retry("overloaded")]).activity, "Claude is overloaded, retrying (2/10)…");
  assert.equal(reduce([retry("unknown")]).activity, "Connection problem, retrying (2/10)…");
});
