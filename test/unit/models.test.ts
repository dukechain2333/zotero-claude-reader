import assert from "node:assert/strict";
import { test } from "node:test";
import { readModelList } from "../../src/plugin/claude/model-list.ts";
import { defaultLabel, modelLabel, modelOptions } from "../../src/shared/models.ts";

/** An answer of Claude Code 2.1.358, without what the plugin does not use. */
const CAPABILITIES = {
  claude_code_version: "2.1.358",
  account: { email: "reader@example.com", organization: "Example" },
  models: [
    { value: "default", resolvedModel: "claude-opus-5-6", description: "Opus 5.6 · For complex work" },
    { value: "opus", resolvedModel: "claude-opus-5-6", description: "For complex work" },
    { value: "fable", resolvedModel: "claude-fable-5-2", description: "For your toughest challenges" },
    { value: "sonnet", resolvedModel: "claude-sonnet-5-6" },
    { value: "haiku", resolvedModel: "claude-haiku-5-5" },
    { value: "claude-opus-5-5", resolvedModel: "claude-opus-5-5", overflow: true },
    { value: "claude-haiku-4-5-20251001", resolvedModel: "claude-haiku-4-5-20251001", overflow: true },
    { value: "claude-opus-4-8", resolvedModel: "claude-opus-4-8", overflow: true },
  ],
};
const LIST = readModelList(CAPABILITIES, { applied: { model: "claude-haiku-5-5" } })!;

test("the list has the models by family, and nothing about the account", () => {
  assert.deepEqual(
    LIST.options.map(({ value, isOlder }) => (isOlder ? `(${value})` : value)),
    ["fable", "opus", "(claude-opus-5-5)", "(claude-opus-4-8)", "sonnet", "haiku", "(claude-haiku-4-5-20251001)"],
  );
  assert.deepEqual(LIST.options[1], {
    value: "opus",
    id: "claude-opus-5-6",
    description: "For complex work",
    isOlder: false,
  });
  assert.equal(LIST.version, "2.1.358");
  assert.ok(!JSON.stringify(LIST).includes("example"));
});

test("the default can come from the user's Claude Code settings", () => {
  assert.equal(LIST.defaultId, "claude-haiku-5-5");
  assert.equal(readModelList(CAPABILITIES, undefined)?.defaultId, "claude-opus-5-6");
});

test("answers without models are no list", () => {
  assert.equal(readModelList(undefined, undefined), null);
  assert.equal(readModelList({ models: [{ value: "opus", displayName: "Opus" }] }, undefined), null);
});

test("labels say which version answers", () => {
  assert.equal(modelLabel("opus", LIST), "Opus 5.6");
  assert.equal(modelLabel("claude-opus-5-5", LIST), "Opus 5.5");
  assert.equal(modelLabel("", LIST), "Haiku 5.5");
  assert.equal(defaultLabel("", LIST), "Default (Haiku 5.5)");
  assert.equal(defaultLabel("sonnet", LIST), "Default (Sonnet 5.6)");
});

test("labels claim no version that is not known", () => {
  assert.equal(modelLabel("opus", null), "Opus");
  assert.equal(modelLabel("claude-opus-5-5", null), "Opus 5.5");
  assert.equal(modelLabel("my-model", LIST), "my-model");
  assert.equal(modelLabel("", null), "Default model");
  assert.equal(defaultLabel("", null), "Default model");
  assert.equal(defaultLabel("sonnet", null), "Default (Sonnet)");
});

test("menus always contain the chosen model", () => {
  const values = (chosen: string, list: typeof LIST | null) => modelOptions(chosen, list).map(({ value }) => value);
  assert.deepEqual(values("", null), ["fable", "opus", "sonnet", "haiku"]);
  assert.deepEqual(values("claude-opus-4-1", null), ["fable", "opus", "sonnet", "haiku", "claude-opus-4-1"]);
  assert.equal(values("opus", LIST).length, LIST.options.length);
  assert.equal(values("claude-opus-4-1", LIST).at(-1), "claude-opus-4-1");
});
