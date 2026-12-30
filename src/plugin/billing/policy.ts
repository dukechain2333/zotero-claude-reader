// Decides which account pays for a turn and when to switch to the other one.

import type { BillingMode, Credential, ErrorKind, TurnError } from "../../shared/types.ts";

export interface BillingSituation {
  hasApiKey: boolean;
  spentUSD: number;
  budgetUSD: number;
  /** Set while the subscription refuses requests. Milliseconds since the epoch. */
  planBlockedUntil?: number;
  now: number;
}

export type CredentialPlan =
  | { ok: true; order: Credential[]; notice?: string }
  | { ok: false; error: TurnError };

const NO_KEY: TurnError = {
  kind: "no-key",
  message: "Add one in the settings, or bill to your subscription.",
};

/** The accounts to try for the next turn, in order. */
export function planCredentials(mode: BillingMode, situation: BillingSituation): CredentialPlan {
  const { hasApiKey, spentUSD, budgetUSD, planBlockedUntil, now } = situation;
  const withinBudget = spentUSD < budgetUSD;
  const planBlocked = planBlockedUntil !== undefined && planBlockedUntil > now;

  switch (mode) {
    case "subscription":
      return { ok: true, order: ["subscription"] };
    case "api":
      if (!hasApiKey) return { ok: false, error: NO_KEY };
      if (!withinBudget) {
        return {
          ok: false,
          error: {
            kind: "budget",
            message:
              `Your budget for the plugin is $${budgetUSD} a month. ` +
              "Raise it in the settings, or bill to your subscription.",
          },
        };
      }
      return { ok: true, order: ["api"] };
    case "api-first":
      if (!hasApiKey) return { ok: true, order: ["subscription"] };
      if (!withinBudget) {
        return {
          ok: true,
          order: ["subscription"],
          notice: "Billed to your subscription: this month's API budget is used up.",
        };
      }
      return { ok: true, order: ["api", "subscription"] };
    case "subscription-first":
      if (!hasApiKey || !withinBudget) return { ok: true, order: ["subscription"] };
      return planBlocked
        ? { ok: true, order: ["api"], notice: "Billed to your API key: your plan's usage limit is reached." }
        : { ok: true, order: ["subscription", "api"] };
  }
}

const SWITCHABLE: Record<Credential, ErrorKind[]> = {
  api: ["billing", "invalid-key", "rate-limit", "budget"],
  subscription: ["rate-limit", "signed-out", "billing"],
};

/** Whether a failed turn is worth repeating with the other account. */
export function shouldSwitch(from: Credential, error: TurnError): boolean {
  return SWITCHABLE[from].includes(error.kind);
}

/** What was spent through the API key in US dollars, by local day such as "2026-12-30". */
export type Ledger = Record<string, number>;

/** The spending since the budget last started over. */
export function spentInPeriod(ledger: Ledger, now: Date, resetDay: number): number {
  const start = dayKey(periodStart(now, resetDay));
  return Object.entries(ledger).reduce((sum, [day, cost]) => (day >= start ? sum + cost : sum), 0);
}

/**
 * The day on which the budget last started over, in local time. A month that is
 * too short for `resetDay` uses its last day.
 */
export function periodStart(now: Date, resetDay: number): Date {
  const startIn = (month: number) => {
    const lastDay = new Date(now.getFullYear(), month + 1, 0).getDate();
    return new Date(now.getFullYear(), month, Math.min(resetDay, lastDay));
  };
  const start = startIn(now.getMonth());
  return start <= now ? start : startIn(now.getMonth() - 1);
}

export function dayKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
