import { PLUGIN_PREFIX } from "./messages.js";
import type { UsageReport } from "./types.js";

type Price = { input: number; output: number };

/**
 * USD per million tokens, by provider family and then model. Prices change, so the estimate is only as current as this
 * table.
 */
const PRICES: Partial<Record<string, Partial<Record<string, Price>>>> = {
  // Haiku 5.5 is priced for prompts up to 100k tokens. Longer prompts cost more, which batches never reach.
  anthropic: {
    "claude-haiku-5-5": { input: 0.1, output: 0.5 },
    "claude-haiku-4-5": { input: 1, output: 5 },
  },
  openai: {
    "gpt-4.1": { input: 2, output: 8 },
    "gpt-4.1-mini": { input: 0.4, output: 1.6 },
    "gpt-4o": { input: 2.5, output: 10 },
    "gpt-4o-mini": { input: 0.15, output: 0.6 },
    "gpt-5-mini": { input: 0.25, output: 2 },
    "gpt-5-nano": { input: 0.05, output: 0.4 },
  },
};

/** Estimated USD cost of one request, or undefined when the model has no price or the token counts are missing. */
export function estimateCost(report: UsageReport): number | undefined {
  const price = PRICES[report.provider]?.[report.model];
  if (price === undefined || report.inputTokens === undefined || report.outputTokens === undefined) return undefined;
  return (report.inputTokens * price.input + report.outputTokens * price.output) / 1_000_000;
}

const costLog = (message: string): void =>
  console.log(`[${PLUGIN_PREFIX} costs] ${new Date().toISOString()} ${message}`);

/** Logs one AI request: the locale pair, the message IDs, the model, the token counts and the estimated cost. */
export function logUsage(sourceLocale: string, locale: string, report: UsageReport): void {
  const tokens =
    report.inputTokens === undefined || report.outputTokens === undefined
      ? "tokens not reported"
      : `${report.inputTokens} input + ${report.outputTokens} output tokens`;
  const cost = estimateCost(report);
  const price = cost === undefined ? "cost unknown" : `cost $${cost.toFixed(6)}`;
  costLog(
    `${sourceLocale} -> ${locale} ${report.ids.length} messages (${report.ids.join(", ")}) via ${report.provider} ${report.model}: ${tokens}, ${price}`,
  );
}

/** Logs translations from a provider that did not report usage, so there is no cost to show. */
export function logUnreportedUsage(sourceLocale: string, locale: string, count: number): void {
  costLog(`${sourceLocale} -> ${locale} ${count} messages translated, provider reported no usage: cost unknown`);
}
