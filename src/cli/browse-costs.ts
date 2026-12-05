import type { CallCost } from "../types.js";

/** Totals over a set of AI calls. */
export interface CostTotals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Summed estimated cost in USD, over the calls that have one. */
  cost: number;
  /** Calls with no estimated cost: the model has no price, or the provider reported no token counts. */
  unpriced: number;
}

/** The totals for one model or one month. */
export interface CostRow {
  label: string;
  totals: CostTotals;
}

export interface CostSummary {
  totals: CostTotals;
  /** One row per provider and model, the most expensive first. */
  models: CostRow[];
  /** One row per UTC month (`YYYY-MM`), oldest first. */
  months: CostRow[];
}

const emptyTotals = (): CostTotals => ({ calls: 0, inputTokens: 0, outputTokens: 0, cost: 0, unpriced: 0 });

function addCall(totals: CostTotals, call: CallCost): void {
  totals.calls += 1;
  totals.inputTokens += call.inputTokens ?? 0;
  totals.outputTokens += call.outputTokens ?? 0;
  if (call.cost === undefined) totals.unpriced += 1;
  else totals.cost += call.cost;
}

function groupBy(calls: CallCost[], keyOf: (call: CallCost) => string): CostRow[] {
  const groups = new Map<string, CostTotals>();
  for (const call of calls) {
    const key = keyOf(call);
    const totals = groups.get(key) ?? emptyTotals();
    addCall(totals, call);
    groups.set(key, totals);
  }
  return [...groups].map(([label, totals]) => ({ label, totals }));
}

/** Totals the recorded AI calls overall, per model and per month. */
export function summarizeCosts(calls: CallCost[]): CostSummary {
  const totals = emptyTotals();
  for (const call of calls) addCall(totals, call);
  return {
    totals,
    models: groupBy(calls, (call) => `${call.provider} ${call.model}`).sort(
      (a, b) => b.totals.cost - a.totals.cost || a.label.localeCompare(b.label),
    ),
    months: groupBy(calls, (call) => call.at.slice(0, 7)).sort((a, b) => a.label.localeCompare(b.label)),
  };
}

/** The summary of a registry with no recorded calls. */
export const NO_COSTS: CostSummary = summarizeCosts([]);
