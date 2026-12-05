import { afterEach, describe, expect, it, vi } from "vitest";

import { mapWithConcurrency } from "../src/core/concurrency.js";
import { buildCatalogs } from "../src/core/engine.js";
import { PartialTranslationError } from "../src/errors.js";
import { reconcile } from "../src/identity/registry.js";
import type { ExtractedMessage, Registry, TranslationProvider } from "../src/types.js";

const message = (start: number, source = "Save", file = "App.tsx"): ExtractedMessage => ({
  source,
  file,
  start,
  end: start + source.length,
  component: "App",
  fingerprint: `fp-${source}`,
});

const emptyRegistry = (): Registry => ({ version: 1, entries: {}, costs: {} });

const baseInput = {
  registry: emptyRegistry(),
  orphanRetentionMinutes: 30 * 24 * 60,
  sourceLocale: "en",
  localeConcurrency: 2,
  previous: new Map(),
  debug: false,
  costs: false,
};

describe("buildCatalogs", () => {
  it("passes a free-form hint through translation requests", async () => {
    const hinted = {
      ...message(1, "{count} seconds ago"),
      autoPlural: true,
      hint: "Use Now at zero; use Later above five",
    };
    const translate = vi.fn<TranslationProvider["translate"]>(({ messages }) =>
      Promise.resolve(
        Object.fromEntries(
          messages.map((message) => [message.id, "{count, plural, =0 {Jetzt} other {vor # Sekunden}}"]),
        ),
      ),
    );
    const provider: TranslationProvider = { translate };

    await buildCatalogs({
      ...baseInput,
      files: [{ file: "App.tsx", messages: [hinted] }],
      locales: ["de"],
      provider,
    });

    expect(translate).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [
          expect.objectContaining({
            source: "{count} seconds ago",
            autoPlural: true,
            hint: "Use Now at zero; use Later above five",
          }),
        ],
      }),
    );
  });

  it("generates a source-locale catalogue for hinted tt() messages only", async () => {
    const hinted = {
      ...message(1, "{count} minutes ago"),
      autoPlural: true,
      hint: "Use Now at zero",
    };
    const plain = message(30, "Save");
    const translate = vi.fn<TranslationProvider["translate"]>(({ messages }) =>
      Promise.resolve(
        Object.fromEntries(
          messages.map((message) => [
            message.id,
            message.hint === undefined
              ? "Save"
              : "{count, plural, =0 {Booya} one {# minute ago} other {# minutes ago}}",
          ]),
        ),
      ),
    );
    const provider: TranslationProvider = { translate };

    const result = await buildCatalogs({
      ...baseInput,
      files: [{ file: "App.tsx", messages: [hinted, plain] }],
      locales: ["de"],
      provider,
    });

    const hintedId = result.messages.find((message) => message.source === "{count} minutes ago")?.id;
    const plainId = result.messages.find((message) => message.source === "Save")?.id;
    expect(hintedId).not.toBeUndefined();
    expect(result.sourceFile.messages[hintedId as string]).toBe(
      "{count, plural, =0 {Booya} one {# minute ago} other {# minutes ago}}",
    );
    expect(plainId).not.toBeUndefined();
    expect(result.sourceFile.messages[plainId as string]).toBe("Save");
  });

  it("rewrites the English source of a tauto() hint from its seed", async () => {
    const tauto = { ...message(1, "Hello {name}"), hint: "Be very formal" };
    const translate = vi.fn<TranslationProvider["translate"]>(({ targetLocale, messages }) =>
      Promise.resolve(
        Object.fromEntries(
          messages.map((m) => [m.id, targetLocale === "en" ? "Most gracious greetings, {name}." : "Hallo {name}"]),
        ),
      ),
    );

    const result = await buildCatalogs({
      ...baseInput,
      files: [{ file: "App.tsx", messages: [tauto] }],
      locales: ["de"],
      provider: { translate },
    });

    expect(translate).toHaveBeenCalledWith(
      expect.objectContaining({
        targetLocale: "en",
        messages: [expect.objectContaining({ source: "Hello {name}", hint: "Be very formal" })],
      }),
    );
    expect(result.sourceFile.messages[result.messages[0].id]).toBe("Most gracious greetings, {name}.");
  });

  it("builds the source catalogue and translates every requested locale", async () => {
    const provider: TranslationProvider = {
      translate: vi.fn(({ targetLocale, messages }: Parameters<TranslationProvider["translate"]>[0]) =>
        Promise.resolve(Object.fromEntries(messages.map((m) => [m.id, `${targetLocale}:${m.source}`]))),
      ),
    };
    const result = await buildCatalogs({
      ...baseInput,
      files: [{ file: "App.tsx", messages: [message(1, "Save"), message(20, "Cancel")] }],
      locales: ["de", "fr"],
      provider,
    });
    const [saveId, cancelId] = result.messages.map((m) => m.id);
    expect(result.sourceFile.messages).toEqual({ [saveId]: "Save", [cancelId]: "Cancel" });
    expect(result.locales.get("de")?.file.messages).toEqual({ [saveId]: "de:Save", [cancelId]: "de:Cancel" });
    expect(result.locales.get("fr")?.file.messages).toEqual({ [saveId]: "fr:Save", [cancelId]: "fr:Cancel" });
    expect(result.failures.size).toBe(0);
    expect(result.registry.entries[saveId]).toMatchObject({ source: "Save", status: "active" });
  });

  it("does not mutate the registry it is given", async () => {
    const registry = emptyRegistry();
    await buildCatalogs({ ...baseInput, registry, files: [{ file: "App.tsx", messages: [message(1)] }], locales: [] });
    expect(registry.entries).toEqual({});
  });

  it("keeps the previous file for a locale whose translation threw and reports the error", async () => {
    const error = new Error("quota exceeded");
    const provider: TranslationProvider = {
      translate: vi.fn(({ targetLocale }) => (targetLocale === "fr" ? Promise.reject(error) : Promise.resolve({}))),
    };
    const result = await buildCatalogs({
      ...baseInput,
      files: [{ file: "App.tsx", messages: [message(1)] }],
      locales: ["de", "fr"],
      provider,
    });
    expect(result.locales.has("de")).toBe(true);
    expect(result.locales.has("fr")).toBe(false);
    expect(result.failures.get("fr")).toBe(error);
  });

  it("uses the previous locale file when one exists and does not translate messages already stored", async () => {
    const translate = vi.fn(() => Promise.resolve({}));
    const provider: TranslationProvider = { translate };
    const first = await buildCatalogs({
      ...baseInput,
      files: [{ file: "App.tsx", messages: [message(1)] }],
      locales: ["de"],
      provider,
    });
    const id = first.messages[0].id;
    const previous = new Map([["de", { messages: { [id]: "Speichern" }, sources: { [id]: "Save" } }]]);
    const second = await buildCatalogs({
      ...baseInput,
      registry: first.registry,
      files: [{ file: "App.tsx", messages: [message(1)] }],
      locales: ["de"],
      provider,
      previous,
    });
    expect(translate).toHaveBeenCalledTimes(1);
    expect(second.locales.get("de")?.file.messages).toEqual({ [id]: "Speichern" });
  });

  it("returns ambiguous sources and pruned orphans from the registry reconciliation", async () => {
    const first = reconcile(emptyRegistry(), [message(1), message(50), message(90, "Other")]);
    const result = await buildCatalogs({
      ...baseInput,
      registry: first.registry,
      orphanRetentionMinutes: 0,
      files: [{ file: "App.tsx", messages: [message(1)] }],
      locales: [],
    });
    expect(result.ambiguous).toEqual(["Save"]);
    // The second "Save" occurrence and "Other" are both gone from the source, and retention is 0.
    expect(result.pruned.map((e) => e.source)).toEqual(["Save", "Other"]);
    expect(result.locales.size).toBe(0);
  });

  it("returns the translation messages in the order the files were given", async () => {
    const result = await buildCatalogs({
      ...baseInput,
      files: [
        { file: "A.tsx", messages: [message(1, "First", "A.tsx")] },
        { file: "B.tsx", messages: [message(1, "Second", "B.tsx")] },
      ],
      locales: [],
    });
    expect(result.messages.map((m) => [m.file, m.source])).toEqual([
      ["A.tsx", "First"],
      ["B.tsx", "Second"],
    ]);
  });

  it("keeps partial translations from a locale whose batches partly failed", async () => {
    const provider: TranslationProvider = {
      translate: vi.fn(({ messages }: Parameters<TranslationProvider["translate"]>[0]) =>
        Promise.reject(new PartialTranslationError("1 messages failed", { [messages[0].id]: "Speichern" }, 1)),
      ),
    };
    const result = await buildCatalogs({
      ...baseInput,
      files: [{ file: "App.tsx", messages: [message(1)] }],
      locales: ["de"],
      provider,
    });
    expect(result.locales.get("de")).toMatchObject({
      failed: 1,
      file: { messages: { [result.messages[0].id]: "Speichern" } },
    });
  });
});

describe("buildCatalogs costs", () => {
  afterEach(() => vi.restoreAllMocks());

  const reportingProvider = (model: string): TranslationProvider => ({
    translate: vi.fn<TranslationProvider["translate"]>((input) => {
      input.onUsage?.({
        provider: "openai",
        model,
        ids: input.messages.map((m) => m.id),
        inputTokens: 1000,
        outputTokens: 500,
      });
      return Promise.resolve(Object.fromEntries(input.messages.map((m) => [m.id, "Speichern"])));
    }),
  });
  const files = [{ file: "App.tsx", messages: [message(1)] }];

  it("records each AI call with its estimated cost when costs is on", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    const result = await buildCatalogs({
      ...baseInput,
      files,
      locales: ["de"],
      provider: reportingProvider("gpt-4o-mini"),
      costs: true,
    });

    const calls = Object.values(result.registry.costs);
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call.id).toMatch(/^call_[0-9a-f]{16}$/);
    expect(Number.isNaN(Date.parse(call.at))).toBe(false);
    expect(call).toMatchObject({
      sourceLocale: "en",
      locale: "de",
      provider: "openai",
      model: "gpt-4o-mini",
      ids: [result.messages[0].id],
      inputTokens: 1000,
      outputTokens: 500,
      cost: 0.00045,
    });
  });

  it("leaves the cost out of a call whose model has no price", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    const result = await buildCatalogs({
      ...baseInput,
      files,
      locales: ["de"],
      provider: reportingProvider("unpriced-model"),
      costs: true,
    });

    const [call] = Object.values(result.registry.costs);
    expect(call).toMatchObject({ model: "unpriced-model", inputTokens: 1000, outputTokens: 500 });
    expect(call).not.toHaveProperty("cost");
  });

  it("records no calls when costs is off", async () => {
    const result = await buildCatalogs({
      ...baseInput,
      files,
      locales: ["de"],
      provider: reportingProvider("gpt-4o-mini"),
    });

    expect(result.registry.costs).toEqual({});
  });
});

describe("mapWithConcurrency", () => {
  it("runs at most the given number of tasks at once", async () => {
    let active = 0;
    let peak = 0;
    const results = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return n * 10;
    });
    expect(peak).toBe(2);
    expect(results.map((r) => r.status === "fulfilled" && r.value)).toEqual([10, 20, 30, 40, 50]);
  });

  it("keeps going after a failure and reports it as rejected in place", async () => {
    const results = await mapWithConcurrency(["a", "b", "c"], 1, (item) => {
      if (item === "b") return Promise.reject(new Error("nope"));
      return Promise.resolve(item.toUpperCase());
    });
    expect(results[0]).toEqual({ status: "fulfilled", value: "A" });
    expect(results[1]).toMatchObject({ status: "rejected" });
    expect(results[2]).toEqual({ status: "fulfilled", value: "C" });
  });

  it("returns an empty result for no items and treats a non-positive limit as one", async () => {
    expect(await mapWithConcurrency([], 4, () => Promise.resolve(1))).toEqual([]);
    const task = vi.fn((n: number) => Promise.resolve(n));
    expect(await mapWithConcurrency([1, 2], 0, task)).toEqual([
      { status: "fulfilled", value: 1 },
      { status: "fulfilled", value: 2 },
    ]);
  });
});
