import assert from "node:assert/strict";
import { test } from "node:test";
import { dollars, folderName, formatResetTime, inQuotes, modelName, percent, relativeTime } from "../../src/shared/format.ts";
import { firstPrompts, parseQuickPrompts } from "../../src/shared/quick-prompts.ts";

test("model names", () => {
  assert.equal(modelName("claude-opus-5-6"), "Opus 5.6");
  assert.equal(modelName("claude-haiku-5-5-20260101"), "Haiku 5.5");
  assert.equal(modelName("claude-fable-6"), "Fable 6");
  assert.equal(modelName("claude-fable-6-20270101"), "Fable 6");
  assert.equal(modelName("something-else"), "something-else");
});

test("amounts", () => {
  assert.equal(dollars(0), "$0.00");
  assert.equal(dollars(0.004), "<$0.01");
  assert.equal(dollars(12.345), "$12.35");
  assert.equal(percent(0.426), "43%");
});

test("folder names on every system", () => {
  assert.equal(folderName("/home/reader/Papers/"), "Papers");
  assert.equal(folderName("C:\\Users\\reader\\Papers"), "Papers");
  assert.equal(folderName("/"), "/");
});

test("titles that contain a quote", () => {
  assert.equal(inQuotes("Explain: “where p is” and “q”"), "“Explain: ‘where p is’ and ‘q’”");
});

test("times", () => {
  const now = new Date(2026, 5, 15, 12).getTime();
  assert.equal(relativeTime(now - 20_000, now), "just now");
  assert.equal(relativeTime(now - 5 * 60_000, now), "5 min ago");
  assert.equal(relativeTime(now - 3 * 3_600_000, now), "3 h ago");
  assert.equal(relativeTime(new Date(2026, 4, 1).getTime(), now), "May 1");
  assert.equal(relativeTime(new Date(2025, 4, 1).getTime(), now), "May 1, 2025");
  assert.match(formatResetTime(now + 3_600_000, now), /^1:00\sPM$/);
  assert.match(formatResetTime(now + 3 * 86_400_000, now), /^Thu, Jun 18, 12:00\sPM$/);
});

test("quick prompts, one per line", () => {
  assert.deepEqual(parseQuickPrompts("Proof | Prove it. | Slowly.\n\nSummarize\n | nothing\nEmpty |"), [
    { label: "Proof", prompt: "Prove it. | Slowly." },
    { label: "Summarize", prompt: "Summarize" },
  ]);
  assert.equal(parseQuickPrompts("  ").length, 3);
});

test("the first questions are ones that Claude can answer with the access that it has", () => {
  const everything = { about: "library" as const, selection: [], canUseLibrary: true, canFindPapers: true };
  const nothing = { canUseLibrary: false, canFindPapers: false };
  const labels = (changes: object) => firstPrompts({ ...everything, ...changes }).map(({ label }) => label);
  assert.deepEqual(labels({}), ["Overview", "Check for problems", "What is missing"]);
  assert.deepEqual(labels({ canFindPapers: false }), ["Overview", "Check for problems"]);
  assert.deepEqual(labels(nothing), []);
  assert.equal(labels({ about: "paper" }).includes("What to read next"), true);
  assert.deepEqual(labels({ about: "paper", ...nothing }), ["Summary", "What is new", "Reading plan"]);
  const selection = [{ libraryID: 1, key: "ABCD2345", title: "A paper" }];
  assert.deepEqual(labels({ selection, canFindPapers: false }), ["Compare", "Sort in"]);
  assert.deepEqual(labels({ selection, ...nothing }), []);
});
