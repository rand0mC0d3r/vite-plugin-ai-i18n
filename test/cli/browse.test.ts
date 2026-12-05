import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { runBrowser } from "../../src/cli/browse-terminal.js";
import { browse, listLanguages } from "../../src/cli/browse.js";

type BrowserIo = Parameters<typeof runBrowser>[2];

const browser = vi.hoisted(() => ({
  run: vi.fn((_languages?: unknown, _sourceLocale?: unknown, _io?: BrowserIo): Promise<void> => Promise.resolve()),
}));
vi.mock("../../src/cli/browse-terminal.js", () => ({ runBrowser: browser.run }));

const OLD = "2020-01-01T00:00:00.000Z";

/** A stream that reports itself as a terminal, or not, the way `process.stdin` and `process.stdout` do. */
const stream = (isTTY: boolean) => Object.assign(new PassThrough(), { isTTY });

describe("listLanguages", () => {
  let root: string;
  let localesDir: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "autoi18n-browse-"));
    localesDir = path.join(root, ".vite-plugin-ai-auto-i18n", "locales");
    await mkdir(localesDir, { recursive: true });
    await writeFile(
      path.join(localesDir, "en.json"),
      JSON.stringify({ messages: { a: "Hello", b: "Bye" }, sources: { a: "Hello", b: "Bye" } }),
    );
    await writeFile(
      path.join(localesDir, "de.json"),
      JSON.stringify({ messages: { a: "Hallo" }, sources: { a: "Hello" } }),
    );
    await writeFile(path.join(localesDir, "de.sources.json"), JSON.stringify({ messages: {}, sources: {} }));
  });

  afterEach(async () => {
    vi.clearAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it("lists every language sorted by locale, skipping legacy sidecars", async () => {
    const { localesDir: dir, languages } = await listLanguages({ root });
    expect(dir).toBe(localesDir);
    expect(languages.map((language) => language.locale)).toEqual(["de", "en"]);
    expect(languages[0].file.messages).toEqual({ a: "Hallo" });
  });

  it("returns no languages when the catalogue directory does not exist", async () => {
    await rm(localesDir, { recursive: true, force: true });
    const { languages } = await listLanguages({ root });
    expect(languages).toEqual([]);
  });

  it("passes invalid locale file contents to onWarning", async () => {
    await writeFile(path.join(localesDir, "de.json"), JSON.stringify({ messages: { a: 1 }, sources: {} }));
    const onWarning = vi.fn();
    const { languages } = await listLanguages({ root, onWarning });
    expect(onWarning).toHaveBeenCalled();
    expect(languages.map((language) => language.locale)).toEqual(["de", "en"]);
  });
});

describe("browse", () => {
  let root: string;
  let localesDir: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "autoi18n-browse-"));
    localesDir = path.join(root, ".vite-plugin-ai-auto-i18n", "locales");
    await mkdir(localesDir, { recursive: true });
    await writeFile(
      path.join(localesDir, "en.json"),
      JSON.stringify({ messages: { a: "Hello" }, sources: { a: "Hello" } }),
    );
    await writeFile(
      path.join(localesDir, "de.json"),
      JSON.stringify({ messages: { a: "Hallo" }, sources: { a: "Hello" } }),
    );
  });

  afterEach(async () => {
    vi.clearAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it("does not open the browser when there are no locale files", async () => {
    await rm(localesDir, { recursive: true, force: true });
    const result = await browse({ root, input: stream(true), output: stream(true) });
    expect(result).toEqual({ localesDir, opened: false });
    expect(browser.run).not.toHaveBeenCalled();
  });

  it.each([
    ["the input", false, true],
    ["the output", true, false],
  ])("refuses to open without a terminal for %s", async (_name, inputTTY, outputTTY) => {
    await expect(browse({ root, input: stream(inputTTY), output: stream(outputTTY) })).rejects.toThrow(
      "browse needs an interactive terminal",
    );
    expect(browser.run).not.toHaveBeenCalled();
  });

  it("passes the start-up evaluation and a prune callback that reloads the data", async () => {
    await writeFile(
      path.join(root, "vite-i18n.config.js"),
      `export default { locales: ["en", "de"], sourceLocale: "en" };\n`,
    );
    await rm(path.join(localesDir, "de.sources.json"), { force: true });
    const entry = (id: string, status: string, lastSeen: string) => ({
      id,
      source: id,
      component: "App",
      location: "src/a.tsx:1",
      status,
      firstSeen: OLD,
      lastSeen,
      fingerprint: id,
    });
    const entries = {
      a: entry("a", "active", new Date().toISOString()),
      b: entry("b", "active", new Date().toISOString()),
      gone: entry("gone", "orphaned", OLD),
    };
    await writeFile(
      path.join(root, ".vite-plugin-ai-auto-i18n", "registry.json"),
      JSON.stringify({ version: 1, entries }),
    );
    await writeFile(
      path.join(localesDir, "de.json"),
      JSON.stringify({ messages: { a: "Hallo", gone: "Weg" }, sources: {} }),
    );
    const input = stream(true);
    const output = stream(true);

    await browse({ root, input, output });

    const io = browser.run.mock.calls[0]?.[2];
    expect(io?.notice).toEqual({
      status: "ready",
      summary: { orphanedEntries: 1, staleKeys: 1, unconfiguredFiles: 0 },
    });
    const data = await io?.prune?.();
    expect(data?.notice).toEqual({
      status: "ready",
      summary: { orphanedEntries: 0, staleKeys: 0, unconfiguredFiles: 0 },
    });
    expect(data?.languages.map(({ locale }) => locale)).toEqual(["de", "en"]);
    const saved = JSON.parse(await readFile(path.join(root, ".vite-plugin-ai-auto-i18n", "registry.json"), "utf8")) as {
      entries: object;
    };
    expect(Object.keys(saved.entries)).toEqual(["a", "b"]);
  });

  it("shows the costs recorded in the registry, and reloads them after a prune", async () => {
    const call = (id: string, at: string, cost?: number) => ({
      id,
      at,
      sourceLocale: "en",
      locale: "de",
      provider: "openai",
      model: "gpt-4o",
      ids: ["a"],
      inputTokens: 100,
      outputTokens: 10,
      cost,
    });
    const costs = {
      c1: call("c1", "2026-11-03T10:00:00.000Z", 0.25),
      c2: call("c2", "2026-12-01T10:00:00.000Z"),
    };
    const registryFile = path.join(root, ".vite-plugin-ai-auto-i18n", "registry.json");
    await writeFile(registryFile, JSON.stringify({ version: 1, entries: {}, costs }));
    await writeFile(
      path.join(root, "vite-i18n.config.js"),
      `export default { locales: ["en", "de"], sourceLocale: "en" };\n`,
    );

    await browse({ root, input: stream(true), output: stream(true) });

    const io = browser.run.mock.calls[0]?.[2];
    expect(io?.costs?.totals).toEqual({ calls: 2, inputTokens: 200, outputTokens: 20, cost: 0.25, unpriced: 1 });
    expect(io?.costs?.months.map(({ label }) => label)).toEqual(["2026-11", "2026-12"]);

    await writeFile(registryFile, JSON.stringify({ version: 1, entries: {}, costs: { c1: costs.c1 } }));
    const data = await io?.prune?.();
    expect(data?.costs.totals.calls).toBe(1);
  });

  it("reports prune as unavailable when the configuration cannot be loaded", async () => {
    await writeFile(
      path.join(root, ".vite-plugin-ai-auto-i18n", "registry.json"),
      JSON.stringify({ version: 1, entries: {} }),
    );
    const input = stream(true);
    const output = stream(true);

    await browse({ root, input, output });

    const notice = browser.run.mock.calls[0]?.[2]?.notice;
    expect(notice?.status).toBe("unavailable");
    expect(notice?.status === "unavailable" && notice.message.length > 0).toBe(true);
  });

  it("translates on demand and reports the changed locales and warnings in the status", async () => {
    await writeFile(
      path.join(root, "vite-i18n.config.js"),
      `const partial = Object.assign(new Error("rate limited"), { name: "PartialTranslationError", partial: {}, failed: 1 });\n` +
        `export default { locales: ["en", "de"], sourceLocale: "en", provider: { translate: async () => { throw partial; } } };\n`,
    );
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(
      path.join(root, "src", "App.tsx"),
      `import { t } from "virtual:vite-plugin-ai-auto-i18n";\nexport const App = () => t("Save");\n`,
    );
    await browse({ root, input: stream(true), output: stream(true) });

    const data = await browser.run.mock.calls[0]?.[2]?.translate?.();
    expect(data?.status).toMatch(/^Translated de\. .*no translation/);
    expect(data?.languages.map(({ locale }) => locale)).toEqual(["de", "en"]);
  });

  it("reports an up-to-date run, then a run whose configuration is invalid, in the status", async () => {
    await writeFile(
      path.join(root, "vite-i18n.config.js"),
      `export default { locales: ["en", "de"], sourceLocale: "en" };\n`,
    );
    await browse({ root, input: stream(true), output: stream(true) });
    const translate = browser.run.mock.calls[0]?.[2]?.translate;

    await translate?.();
    expect((await translate?.())?.status).toBe("Translations are up to date.");

    await writeFile(path.join(root, "vite-i18n.config.js"), `export default { locales: "de" };\n`);
    expect((await translate?.())?.status).toMatch(/^Translation failed: /);
  });
});
