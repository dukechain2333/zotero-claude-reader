// Tracks what the plugin spent through the API key, so it can stay in a budget.
//
// The numbers are Claude Code's list-price estimates for this plugin only. The
// Claude Console has the authoritative balance.

import { dataDir, readJSON, writeJSON } from "../env.ts";
import { prefs } from "../prefs.ts";
import { dayKey, type Ledger, spentInPeriod } from "./policy.ts";

let ledger: Ledger | null = null;

const path = () => dataDir("api-spending.json");

export async function loadLedger(): Promise<void> {
  ledger ??= (await readJSON<Ledger>(path())) ?? {};
}

/** The spending in the current budget period. */
export function apiSpentUSD(): number {
  return spentInPeriod(ledger ?? {}, new Date(), prefs.budgetResetDay);
}

export async function recordApiSpending(costUSD: number): Promise<void> {
  if (!(costUSD > 0)) return;
  await loadLedger();
  const today = dayKey(new Date());
  ledger![today] = (ledger![today] ?? 0) + costUSD;
  await writeJSON(path(), ledger);
}
