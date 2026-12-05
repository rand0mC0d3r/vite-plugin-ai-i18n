import { afterEach, describe, expect, it, type Mock, vi } from "vitest";

import { translateLocale } from "../src/core/translate.js";
import { PartialTranslationError } from "../src/errors.js";
import { emptyLocaleFile } from "../src/io/store.js";
import type { TranslationProvider, TranslationRequest } from "../src/types.js";

const text = (id: string, source = "Save"): TranslationRequest => ({ id, source, context: "" });

type Translate = TranslationProvider["translate"];

const provider = (result: Record<string, string>): { translate: Mock<Translate> } => ({
  translate: vi.fn<Translate>(() => Promise.resolve(result)),
});

const base = { sourceLocale: "en", locale: "de" };

describe("translateLocale costs", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs the usage a provider reports, once per request, when costs is on", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const p = {
      translate: vi.fn<Translate>((input) => {
        input.onUsage?.({
          provider: "openai",
          model: "gpt-4.1-mini",
          ids: ["a"],
          inputTokens: 10,
          outputTokens: 5,
        });
        return Promise.resolve({ a: "Speichern" });
      }),
    };

    await translateLocale({ ...base, provider: p, requests: [text("a")], previous: emptyLocaleFile(), costs: true });

    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toContain("en -> de 1 messages (a) via openai gpt-4.1-mini");
  });

  it("logs unknown cost when a provider that reports no usage translates messages, if costs is on", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const p = provider({ a: "Speichern", b: "Abbrechen" });

    await translateLocale({
      ...base,
      provider: p,
      requests: [text("a"), text("b", "Cancel")],
      previous: emptyLocaleFile(),
      costs: true,
    });

    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toContain("en -> de 2 messages translated, provider reported no usage");
  });

  it("neither logs nor passes onUsage when costs is off, and returns no calls", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const p = provider({ a: "Speichern" });

    const result = await translateLocale({
      ...base,
      provider: p,
      requests: [text("a")],
      previous: emptyLocaleFile(),
      costs: false,
    });

    expect(log).not.toHaveBeenCalled();
    expect(p.translate.mock.calls[0][0]).not.toHaveProperty("onUsage");
    expect(result.calls).toEqual([]);
  });

  it("returns each reported request in calls, including those made before a partial failure", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const report = { provider: "openai", model: "gpt-4.1-mini", ids: ["a"], inputTokens: 10, outputTokens: 5 };
    const p: TranslationProvider = {
      translate: vi.fn<TranslationProvider["translate"]>((input) => {
        input.onUsage?.(report);
        return Promise.reject(
          new PartialTranslationError("1 messages failed to translate: busy", { a: "Speichern" }, 1),
        );
      }),
    };

    const result = await translateLocale({
      ...base,
      provider: p,
      requests: [text("a"), text("b")],
      previous: emptyLocaleFile(),
      costs: true,
    });

    expect(result.calls).toEqual([report]);
  });
});

describe("translateLocale", () => {
  afterEach(() => vi.restoreAllMocks());

  it("requests every message when the previous file is empty and stores the results with their sources", async () => {
    const p = provider({ a: "Speichern", b: "Abbrechen" });
    const result = await translateLocale({
      ...base,
      provider: p,
      requests: [text("a"), text("b", "Cancel")],
      previous: emptyLocaleFile(),
    });
    expect(p.translate).toHaveBeenCalledWith({
      sourceLocale: "en",
      targetLocale: "de",
      messages: [text("a"), text("b", "Cancel")],
    });
    expect(result.file).toEqual({ messages: { a: "Speichern", b: "Abbrechen" }, sources: { a: "Save", b: "Cancel" } });
    expect(result).toMatchObject({ untranslated: 0, requested: 2, failed: 0, failure: undefined });
  });

  it("does not call the provider when every message is already translated from the same source", async () => {
    const p = provider({});
    const previous = { messages: { a: "Speichern" }, sources: { a: "Save" } };
    const result = await translateLocale({ ...base, provider: p, requests: [text("a")], previous });
    expect(p.translate).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      requested: 0,
      untranslated: 0,
      file: { messages: { a: "Speichern" }, sources: { a: "Save" } },
    });
  });

  it("re-requests a message whose recorded source no longer matches", async () => {
    const p = provider({ a: "Neu" });
    const previous = { messages: { a: "Alt" }, sources: { a: "Old text" } };
    const result = await translateLocale({ ...base, provider: p, requests: [text("a")], previous });
    expect(p.translate.mock.calls[0][0].messages).toEqual([text("a")]);
    expect(result.file.messages).toEqual({ a: "Neu" });
    expect(result.file.sources).toEqual({ a: "Save" });
  });

  it("rejects a translation that drops or renames an ICU argument so it is requested again", async () => {
    const source = "{count, plural, one {# file} other {# files}}";
    const p = provider({ a: "{anzahl, plural, one {# Datei} other {# Dateien}}" });
    const result = await translateLocale({
      ...base,
      provider: p,
      requests: [text("a", source)],
      previous: emptyLocaleFile(),
    });
    expect(result.file.messages).toEqual({});
    expect(result.untranslated).toBe(1);
  });

  it("rejects an auto-plural translation that is not an ICU count plural", async () => {
    const p = provider({ a: "{anzahl} Elemente" });
    const request = { ...text("a", "{count} items"), autoPlural: true };
    const result = await translateLocale({
      ...base,
      provider: p,
      requests: [request],
      previous: emptyLocaleFile(),
    });
    expect(result.file.messages).toEqual({});
    expect(result.untranslated).toBe(1);
  });

  it("accepts an auto-plural translation that adds the count argument to a source without it", async () => {
    const nobody = "{count, plural, =0 {Niemand bearbeitet} one {{name} bearbeitet} other {{name} und # weitere}}";
    const p = provider({ a: nobody });
    const request = {
      ...text("a", "{name} is editing this document"),
      autoPlural: true,
      hint: "If count = 0, then say Nobody is editing this document.",
    };
    const result = await translateLocale({
      ...base,
      provider: p,
      requests: [request],
      previous: emptyLocaleFile(),
    });
    expect(result.file.messages).toEqual({ a: nobody });
    expect(result.untranslated).toBe(0);
  });

  it("forwards an auto-plural hint unchanged to the provider", async () => {
    const p = provider({ a: "{count, plural, =0 {Jetzt} one {vor # Sekunde} other {vor # Sekunden}}" });
    const request = {
      ...text("a", "{count} seconds ago"),
      autoPlural: true,
      hint: "Use Now at zero; use Later above five",
    };
    await translateLocale({
      ...base,
      provider: p,
      requests: [request],
      previous: emptyLocaleFile(),
    });
    expect(p.translate.mock.calls[0][0].messages).toEqual([request]);
  });

  it("keeps a hinted non-plural translation that has no plural branch", async () => {
    const p = provider({ a: "Hallo {name}, Euer Hoheit" });
    const request = { ...text("a", "Hello {name}"), hint: "Be very formal" };
    const result = await translateLocale({ ...base, provider: p, requests: [request], previous: emptyLocaleFile() });
    expect(result.file.messages).toEqual({ a: "Hallo {name}, Euer Hoheit" });
    expect(result.untranslated).toBe(0);
  });

  it("prunes keys for messages that are no longer active", async () => {
    const previous = { messages: { keep: "Behalten", gone: "Weg" }, sources: { keep: "Keep", gone: "Gone" } };
    const result = await translateLocale({
      ...base,
      provider: provider({}),
      requests: [text("keep", "Keep")],
      previous,
    });
    expect(result.file).toEqual({ messages: { keep: "Behalten" }, sources: { keep: "Keep" } });
  });

  it("leaves messages untranslated when there is no provider, keeping the source as the fallback", async () => {
    const result = await translateLocale({ ...base, requests: [text("a")], previous: emptyLocaleFile() });
    expect(result).toMatchObject({ requested: 1, untranslated: 1, file: { messages: {}, sources: {} } });
  });

  it("drops blank and non-string translations so they are requested again later", async () => {
    const p = provider({ a: "   ", b: 42 as unknown as string });
    const result = await translateLocale({
      ...base,
      provider: p,
      requests: [text("a"), text("b")],
      previous: emptyLocaleFile(),
    });
    expect(result.file.messages).toEqual({});
    expect(result.untranslated).toBe(2);
  });

  it("keeps the partial translations and reports failed batches when the provider throws PartialTranslationError", async () => {
    const error = new PartialTranslationError("1 messages failed to translate: busy", { a: "Speichern" }, 1);
    const p: TranslationProvider = {
      translate: vi.fn(() => Promise.reject(error)),
    };
    const result = await translateLocale({
      ...base,
      provider: p,
      requests: [text("a"), text("b")],
      previous: emptyLocaleFile(),
    });
    expect(result.file.messages).toEqual({ a: "Speichern" });
    expect(result).toMatchObject({ failed: 1, failure: error.message, untranslated: 1 });
  });

  it("rethrows errors that are not partial failures", async () => {
    const p: TranslationProvider = {
      translate: vi.fn(() => Promise.reject(new Error("offline"))),
    };
    await expect(
      translateLocale({ ...base, provider: p, requests: [text("a")], previous: emptyLocaleFile() }),
    ).rejects.toThrow("offline");
  });

  it("logs sent and received messages when debug is enabled", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const p = provider({ a: "Speichern" });
    await translateLocale({
      ...base,
      provider: p,
      requests: [text("a"), text("b")],
      previous: emptyLocaleFile(),
      debug: true,
    });
    const lines = log.mock.calls.map((call) => String(call[0]));
    expect(lines).toEqual([
      expect.stringMatching(/sent en -> de a: "Save" \(context: \)$/),
      expect.stringMatching(/sent en -> de b: "Save" \(context: \)$/),
      expect.stringMatching(/received en -> de a: "Speichern"$/),
      expect.stringMatching(/received en -> de b: \(no translation\)$/),
    ]);
    expect(lines[0]).toMatch(/^\[vite-plugin-ai-auto-i18n debug\] \d{4}-\d{2}-\d{2}T/);
  });

  it("does not log anything when debug is disabled", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await translateLocale({
      ...base,
      provider: provider({ a: "Speichern" }),
      requests: [text("a")],
      previous: emptyLocaleFile(),
    });
    expect(log).not.toHaveBeenCalled();
  });
});
