import assert from "node:assert/strict";
import { test } from "node:test";
import { answer, type Tool } from "../../src/plugin/claude/mcp-protocol.ts";

const calls: unknown[] = [];
const tools: Tool[] = [
  {
    name: "draw",
    description: "Draws.",
    inputSchema: { type: "object", properties: { title: { type: "string" } } },
    maxResultLength: 5000,
    run: async (input, useId) => {
      calls.push([input, useId]);
      if (!input.title) throw new Error("A title is missing.");
      return { text: "Done", image: { type: "image/png", base64: "AAAA" } };
    },
  },
];
const send = (message: object): Promise<any> => answer({ id: 1, ...message }, tools);

test("the server introduces itself and its tools", async () => {
  const { result } = await send({ method: "initialize", params: { protocolVersion: "2025-11-25" } });
  assert.equal(result.protocolVersion, "2025-11-25");
  assert.deepEqual(result.capabilities, { tools: {} });
  const list = await send({ method: "tools/list" });
  assert.equal(list.result.tools[0].name, "draw");
  assert.equal(list.result.tools[0]._meta["anthropic/maxResultSizeChars"], 5000);
  assert.ok(!("run" in list.result.tools[0]));
});

test("a tool gets its input and the id that ties it to the answer", async () => {
  const params = { name: "draw", arguments: { title: "x" }, _meta: { "claudecode/toolUseId": "toolu_1" } };
  const { id, result } = await send({ id: "a", method: "tools/call", params });
  assert.equal(id, "a");
  assert.deepEqual(calls.at(-1), [{ title: "x" }, "toolu_1"]);
  assert.deepEqual(result.content, [
    { type: "text", text: "Done" },
    { type: "image", data: "AAAA", mimeType: "image/png" },
  ]);
});

test("Claude hears about every failure", async () => {
  const failed = await send({ method: "tools/call", params: { name: "draw" } });
  assert.deepEqual(failed.result, { content: [{ type: "text", text: "A title is missing." }], isError: true });
  const misspelled = await send({ method: "tools/call", params: { name: "draw", arguments: { title: "x", size: 3 } } });
  assert.equal(misspelled.result.content[0].text, "Unknown input: size. This tool takes: title.");
  assert.equal(misspelled.result.isError, true);
  const unknown = await send({ method: "tools/call", params: { name: "erase" } });
  assert.equal(unknown.result.isError, true);
  assert.equal((await send({ method: "server/discover" })).error.code, -32601);
});

test("notifications get no answer", async () => {
  assert.equal(await answer({ method: "notifications/initialized" }, tools), null);
});
