import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type BillingSituation,
  dayKey,
  periodStart,
  planCredentials,
  shouldSwitch,
  spentInPeriod,
} from "../../src/plugin/billing/policy.ts";
import type { BillingMode, ErrorKind } from "../../src/shared/types.ts";

const NOW = Date.UTC(2026, 11, 30);

function plan(mode: BillingMode, situation: Partial<BillingSituation> = {}) {
  return planCredentials(mode, { hasApiKey: true, spentUSD: 0, budgetUSD: 100, now: NOW, ...situation });
}

const orderOf = (...args: Parameters<typeof plan>) => {
  const result = plan(...args);
  return result.ok ? result.order : result.error.kind;
};

test("subscription mode never uses the API key", () => {
  assert.deepEqual(orderOf("subscription", { planBlockedUntil: NOW + 1 }), ["subscription"]);
});

test("API mode never falls back to the subscription", () => {
  assert.deepEqual(orderOf("api"), ["api"]);
  assert.equal(orderOf("api", { hasApiKey: false }), "no-key");
  assert.equal(orderOf("api", { spentUSD: 100 }), "budget");
});

test("API first uses the credit while there is some", () => {
  assert.deepEqual(orderOf("api-first"), ["api", "subscription"]);
  assert.deepEqual(plan("api-first", { hasApiKey: false }), { ok: true, order: ["subscription"] });
  const usedUp = plan("api-first", { spentUSD: 100 });
  assert.deepEqual(usedUp.ok && usedUp.order, ["subscription"]);
  assert.match((usedUp.ok && usedUp.notice) || "", /budget is used up/);
});

test("subscription first uses the credit when the plan is at its limit", () => {
  assert.deepEqual(orderOf("subscription-first"), ["subscription", "api"]);
  assert.deepEqual(orderOf("subscription-first", { planBlockedUntil: NOW + 1 }), ["api"]);
  assert.deepEqual(orderOf("subscription-first", { planBlockedUntil: NOW - 1 }), ["subscription", "api"]);
  assert.deepEqual(orderOf("subscription-first", { planBlockedUntil: NOW + 1, spentUSD: 100 }), ["subscription"]);
});

test("only account problems lead to the other account", () => {
  const switches = (from: "api" | "subscription", kind: ErrorKind) => shouldSwitch(from, { kind, message: "" });
  assert.ok(switches("api", "billing"));
  assert.ok(switches("api", "invalid-key"));
  assert.ok(switches("subscription", "rate-limit"));
  assert.ok(switches("subscription", "signed-out"));
  for (const kind of ["unknown", "model", "session-missing"] as const) {
    assert.ok(!switches("api", kind), kind);
    assert.ok(!switches("subscription", kind), kind);
  }
});

/** The day on which the budget last started over, seen from a given day. */
const lastReset = (year: number, month: number, day: number, resetDay: number) =>
  dayKey(periodStart(new Date(year, month - 1, day), resetDay));

test("the budget starts over on the chosen day", () => {
  assert.equal(lastReset(2026, 12, 30, 1), "2026-12-01");
  assert.equal(lastReset(2026, 12, 14, 15), "2026-11-15");
  assert.equal(lastReset(2026, 12, 15, 15), "2026-12-15");
  assert.equal(lastReset(2027, 1, 3, 28), "2026-12-28");
});

test("short months start over on their last day", () => {
  assert.equal(lastReset(2027, 2, 27, 31), "2027-01-31");
  assert.equal(lastReset(2027, 2, 28, 31), "2027-02-28");
  assert.equal(lastReset(2027, 3, 30, 31), "2027-02-28");
  assert.equal(lastReset(2027, 3, 31, 31), "2027-03-31");
  assert.equal(lastReset(2028, 2, 29, 30), "2028-02-29");
  assert.equal(lastReset(2027, 1, 30, 31), "2026-12-31");
});

test("only spending since the last reset counts, whichever day is chosen", () => {
  const ledger = { "2026-11-29": 16, "2026-11-30": 8, "2026-12-14": 1, "2026-12-15": 2, "2026-12-30": 4 };
  const spent = (resetDay: number) => spentInPeriod(ledger, new Date(2026, 11, 30, 23, 59), resetDay);
  assert.equal(spent(1), 7);
  assert.equal(spent(15), 6);
  assert.equal(spent(30), 4);
  assert.equal(spent(31), 15);
  assert.equal(spentInPeriod({}, new Date(2026, 11, 30), 1), 0);
});
