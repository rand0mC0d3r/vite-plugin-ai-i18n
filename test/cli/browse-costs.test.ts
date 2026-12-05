import { describe, expect, it } from "vitest";

import { NO_COSTS, summarizeCosts } from "../../src/cli/browse-costs.js";
import type { CallCost } from "../../src/types.js";

const call = (overrides: Partial<CallCost>): CallCost => ({
  id: "call",
  at: "2026-11-03T10:00:00.000Z",
  sourceLocale: "en",
  locale: "de",
  provider: "openai",
  model: "gpt-4o",
  ids: ["a"],
  inputTokens: 100,
  outputTokens: 20,
  cost: 0.001,
  ...overrides,
});

describe("summarizeCosts", () => {
  it("totals the calls, tokens and cost, and counts the calls without a price as unpriced", () => {
    const summary = summarizeCosts([
      call({ id: "1", inputTokens: 100, outputTokens: 20, cost: 0.5 }),
      call({ id: "2", inputTokens: 50, outputTokens: 5, cost: undefined }),
    ]);
    expect(summary.totals).toEqual({ calls: 2, inputTokens: 150, outputTokens: 25, cost: 0.5, unpriced: 1 });
  });

  it("counts missing token counts as zero", () => {
    const summary = summarizeCosts([call({ inputTokens: undefined, outputTokens: undefined, cost: undefined })]);
    expect(summary.totals).toEqual({ calls: 1, inputTokens: 0, outputTokens: 0, cost: 0, unpriced: 1 });
  });

  it("lists the models most expensive first, with ties ordered by name", () => {
    const summary = summarizeCosts([
      call({ provider: "openai", model: "cheap", cost: 0.1 }),
      call({ provider: "anthropic", model: "pricey", cost: 0.9 }),
      call({ provider: "anthropic", model: "b-tie", cost: 0.2 }),
      call({ provider: "anthropic", model: "a-tie", cost: 0.2 }),
    ]);
    expect(summary.models.map((row) => row.label)).toEqual([
      "anthropic pricey",
      "anthropic a-tie",
      "anthropic b-tie",
      "openai cheap",
    ]);
    expect(summary.models[0]?.totals.calls).toBe(1);
  });

  it("groups calls into UTC months, oldest first", () => {
    const summary = summarizeCosts([
      call({ id: "1", at: "2026-12-01T08:00:00.000Z" }),
      call({ id: "2", at: "2026-11-30T23:59:59.000Z" }),
      call({ id: "3", at: "2026-11-02T00:00:00.000Z" }),
    ]);
    expect(summary.months.map((row) => [row.label, row.totals.calls])).toEqual([
      ["2026-11", 2],
      ["2026-12", 1],
    ]);
  });

  it("returns empty tables when no call is recorded", () => {
    expect(summarizeCosts([])).toEqual(NO_COSTS);
    expect(NO_COSTS.totals.calls).toBe(0);
    expect(NO_COSTS.models).toEqual([]);
    expect(NO_COSTS.months).toEqual([]);
  });
});
