// Runs a request to Claude with the account that should pay for it, and with
// the other one if the first refuses. Conversations, notes and translations
// all go through here.

import type { Credential, TurnError, UsageSnapshot } from "../../shared/types.ts";
import { hasApiKey, loadApiKey } from "../billing/api-key.ts";
import { apiSpentUSD, loadLedger, recordApiSpending } from "../billing/ledger.ts";
import { type CredentialPlan, planCredentials, shouldSwitch } from "../billing/policy.ts";
import { dataDir, errorMessage, logError } from "../env.ts";
import { prefs } from "../prefs.ts";
import { buildOneShotArgs } from "./args.ts";
import type { PlanLimits, TurnReducer, TurnResult } from "./events.ts";
import { findInstall, type Install, InstallError } from "./install.ts";
import { Turn } from "./turn.ts";

/** A failure that already has a message for the user. */
export class ReportedError extends Error {
  readonly error: TurnError;
  constructor(error: TurnError) {
    super(error.message);
    this.error = error;
  }
}

export function toTurnError(error: unknown): TurnError {
  if (error instanceof ReportedError) return error.error;
  if (error instanceof InstallError) return { kind: error.kind, message: error.message };
  logError(error);
  return { kind: "unknown", message: errorMessage(error) };
}

/** A request that can take several attempts, and that the user can stop at any time. */
export class Run {
  stopped = false;
  private turn: Turn | null = null;

  async start(turn: Turn): Promise<TurnResult> {
    if (this.stopped) return { ok: false };
    this.turn = turn;
    try {
      return await turn.run();
    } finally {
      this.turn = null;
    }
  }

  stop(): void {
    this.stopped = true;
    this.turn?.stop();
  }
}

export interface Account {
  install: Install;
  credential: Credential;
  apiKey: string | null;
  /** What is left of the monthly budget. For an API key only. */
  maxBudgetUSD?: number;
  /** Why this account pays, if the user would not expect it. */
  notice?: string;
}

export interface Attempt {
  result: TurnResult;
  reducer: TurnReducer;
  /** What this request cost, without earlier ones in the same session. */
  costUSD?: number;
}

let planLimits: PlanLimits = {};

export function usage(): UsageSnapshot {
  const { fiveHour, sevenDay } = planLimits;
  return {
    ...(fiveHour || sevenDay ? { plan: { fiveHour, sevenDay } } : {}),
    ...(hasApiKey() ? { api: { spentUSD: apiSpentUSD(), budgetUSD: prefs.monthlyBudgetUSD } } : {}),
  };
}

async function planAccounts(): Promise<CredentialPlan> {
  await loadLedger();
  return planCredentials(prefs.billingMode, {
    // Look for the key itself. Without one, Claude Code would use the subscription.
    hasApiKey: loadApiKey() !== null,
    spentUSD: apiSpentUSD(),
    budgetUSD: prefs.monthlyBudgetUSD,
    planBlockedUntil: planLimits.blockedUntil,
    now: Date.now(),
  });
}

/** The API key, if the next request is billed to it. */
export async function nextApiKey(): Promise<string | null> {
  const plan = await planAccounts();
  return plan.ok && plan.order[0] === "api" ? loadApiKey() : null;
}

/** Resolves when the request is complete or stopped. Throws a `ReportedError` when it failed. */
export async function withAccount(run: Run, attempt: (account: Account) => Promise<Attempt>): Promise<void> {
  const [install, plan] = await Promise.all([findInstall(), planAccounts()]);
  if (!plan.ok) throw new ReportedError(plan.error);

  let { notice } = plan;
  for (const [index, credential] of plan.order.entries()) {
    if (run.stopped) return;
    const isApi = credential === "api";
    const { result, reducer, costUSD } = await attempt({
      install,
      credential,
      apiKey: isApi ? loadApiKey() : null,
      notice,
      ...(isApi ? { maxBudgetUSD: Math.max(0.01, prefs.monthlyBudgetUSD - apiSpentUSD()) } : {}),
    });
    if (reducer.limits) planLimits = reducer.limits;
    if (isApi && costUSD) await recordApiSpending(costUSD);
    if (result.ok || run.stopped) return;

    const error = result.error!;
    const next = plan.order[index + 1];
    if (!next || reducer.hasOutput || !shouldSwitch(credential, error)) throw new ReportedError(error);
    notice =
      next === "api"
        ? `Billed to your API key. The subscription answered: ${error.message}`
        : `Billed to your subscription. The API key answered: ${error.message}`;
  }
}

/** A working directory for requests that have nothing to do with a folder. No project's settings are in it. */
export async function emptyDir(): Promise<string> {
  const path = dataDir("empty");
  await IOUtils.makeDirectory(path, { ignoreExisting: true, createAncestors: true });
  return path;
}

export interface OneShotRequest {
  systemPrompt: string;
  /** Content blocks in the format of the Claude Messages API. */
  content: unknown[];
  model: string;
  effort: string;
  /** Called with everything that Claude has written so far. */
  onText(text: string): void;
}

/** Asks for one piece of text. Claude has no tools here, and Claude Code keeps no session. */
export async function runOnce(run: Run, request: OneShotRequest): Promise<string> {
  const { content, onText, ...options } = request;
  const cwd = await emptyDir();
  let text = "";
  await withAccount(run, async ({ install, credential, apiKey, maxBudgetUSD }) => {
    const turn = new Turn({
      install,
      args: buildOneShotArgs({ ...options, maxBudgetUSD }),
      cwd,
      credential,
      apiKey,
      content,
      onUpdate: (reducer) => {
        text = reducer
          .visibleBlocks()
          .map((block) => (block.type === "text" ? block.text : ""))
          .join("");
        onText(text);
      },
    });
    const result = await run.start(turn);
    return { result, reducer: turn.reducer, costUSD: result.totalCostUSD };
  });
  return text;
}
