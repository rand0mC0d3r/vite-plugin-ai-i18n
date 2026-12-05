import { afterEach, describe, expect, it, vi } from "vitest";

import { estimateCost, logUnreportedUsage, logUsage } from "../src/costs.js";
import type { UsageReport } from "../src/types.js";

const report = (overrides: Partial<UsageReport> = {}): UsageReport => ({
  provider: "openai",
  model: "gpt-4.1-mini",
  ids: ["a", "b"],
  inputTokens: 1_000_000,
  outputTokens: 500_000,
  ...overrides,
});

describe("estimateCost", () => {
  it("prices input and output tokens per million from the built-in table", () => {
    // gpt-4.1-mini: $0.40 per million input tokens and $1.60 per million output tokens.
    expect(estimateCost(report())).toBeCloseTo(0.4 + 0.8, 10);
  });

  it("returns undefined for a model without a built-in price", () => {
    expect(estimateCost(report({ model: "unknown-model" }))).toBeUndefined();
  });

  it("returns undefined for a provider without a built-in price, such as Gemini", () => {
    expect(estimateCost(report({ provider: "gemini", model: "gemini-3.5-flash-lite" }))).toBeUndefined();
  });

  it("returns undefined when the provider did not report token counts", () => {
    expect(estimateCost(report({ inputTokens: undefined }))).toBeUndefined();
    expect(estimateCost(report({ outputTokens: undefined }))).toBeUndefined();
  });
});

describe("logUsage", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs the locale pair, the message IDs, the provider, the model, the tokens and the cost", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    logUsage("en", "de", report());

    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0][0]);
    expect(line).toContain("costs]");
    expect(line).toContain("en -> de 2 messages (a, b) via openai gpt-4.1-mini");
    expect(line).toContain("1000000 input + 500000 output tokens");
    expect(line).toContain("cost $1.200000");
  });

  it("says the cost is unknown for a model without a price", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    logUsage("en", "de", report({ model: "unknown-model" }));

    const line = String(log.mock.calls[0][0]);
    expect(line).toContain("via openai unknown-model");
    expect(line).toContain("cost unknown");
  });

  it("says the tokens were not reported when the provider sent no counts", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    logUsage("en", "de", report({ outputTokens: undefined }));

    const line = String(log.mock.calls[0][0]);
    expect(line).toContain("tokens not reported");
    expect(line).toContain("cost unknown");
  });
});

describe("logUnreportedUsage", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs the message count and says the cost is unknown", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    logUnreportedUsage("en", "fr", 3);

    const line = String(log.mock.calls[0][0]);
    expect(line).toContain("en -> fr 3 messages translated, provider reported no usage: cost unknown");
  });
});
