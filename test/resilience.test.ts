import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import { OpenAICompatibleProvider } from "../src/ai/openai.js";
import { extractMessages } from "../src/compiler/extract.js";
import { pruneOrphans, reconcile } from "../src/identity/registry.js";
import { readJsonFile } from "../src/io/files.js";
import { loadRegistry, readLocaleFile } from "../src/io/store.js";
import { createAutoI18nPlugin } from "../src/plugin.js";
import type { ExtractedMessage, Registry, TranslationRequest } from "../src/types.js";

const request = (id: string, source = "Save"): TranslationRequest => ({ id, source, context: "" });

// Request body sent by OpenAICompatibleProvider; only the fields these tests read.
type ChatRequest = { messages: { content: string }[] };

const jsonResponse = (content: unknown, status = 200) =>
  new Response(
    JSON.stringify({
      choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }],
    }),
    { status },
  );

describe("OpenAICompatibleProvider", () => {
  let fetchMock: Mock<typeof fetch>;
  const provider = (extra = {}) => new OpenAICompatibleProvider({ apiKey: "k", model: "m", retryDelayMs: 0, ...extra });
  const input = (messages: TranslationRequest[]) => ({ sourceLocale: "en", targetLocale: "de", messages });

  beforeEach(() => {
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("splits requests into batches of batchSize", async () => {
    fetchMock.mockImplementation((_url, init) => {
      const body = JSON.parse(typeof init?.body === "string" ? init.body : "") as ChatRequest;
      const sent = JSON.parse(body.messages[1].content) as { id: string; text: string }[];
      return Promise.resolve(jsonResponse(Object.fromEntries(sent.map((m) => [m.id, `DE:${m.text}`]))));
    });
    const result = await provider({ batchSize: 2 }).translate(input([request("a"), request("b"), request("c")]));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ a: "DE:Save", b: "DE:Save", c: "DE:Save" });
  });

  it("returns partial results instead of throwing when an ID is missing", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ a: "Speichern", unrequested: "x", b: "   " }));
    const result = await provider().translate(input([request("a"), request("b")]));
    expect(result).toEqual({ a: "Speichern" });
  });

  it("retries a server error and then succeeds", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("busy", { status: 500 }))
      .mockResolvedValueOnce(jsonResponse({ a: "Speichern" }));
    const result = await provider().translate(input([request("a")]));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ a: "Speichern" });
  });

  it("does not retry client errors", async () => {
    fetchMock.mockResolvedValue(new Response("bad key", { status: 401 }));
    await expect(provider().translate(input([request("a")]))).rejects.toThrow(/401/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not include the response body in the error message", async () => {
    fetchMock.mockResolvedValue(new Response("invalid key sk-test-SECRET echoing the source text", { status: 401 }));
    const error = await provider()
      .translate(input([request("a")]))
      .catch((e: unknown) => e as Error);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("Translation API failed (401)");
    expect(error.message).not.toContain("sk-test-SECRET");
  });

  it("honours Retry-After on a rate limit instead of the backoff delay", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("slow down", { status: 429, headers: { "retry-after": "0" } }))
      .mockResolvedValueOnce(jsonResponse({ a: "Speichern" }));
    const result = await provider({ retryDelayMs: 10_000 }).translate(input([request("a")]));
    expect(result).toEqual({ a: "Speichern" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  }, 2_000);

  it("retries malformed JSON content", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse("not json")).mockResolvedValueOnce(jsonResponse({ a: "Speichern" }));
    const result = await provider().translate(input([request("a")]));
    expect(result).toEqual({ a: "Speichern" });
  });

  it("gives up after maxRetries", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response("down", { status: 503 })));
    await expect(provider({ maxRetries: 1 }).translate(input([request("a")]))).rejects.toThrow(/503/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("registry identity", () => {
  const message = (start: number, source = "Save", fingerprint = "fp-save"): ExtractedMessage => ({
    source,
    file: "App.tsx",
    start,
    end: start + 4,
    component: "App",
    fingerprint,
  });

  it("keeps IDs in order when offsets cross a digit boundary", () => {
    const initial = [message(9), message(100)];
    const first = reconcile({ version: 1, entries: {}, costs: {} }, initial);
    const originalIds = first.messages.map((m) => m.id);
    const shifted = [message(105), message(200)];
    const second = reconcile(first.registry, shifted);
    expect(second.messages.map((m) => m.id)).toEqual(originalIds);
    expect(second.ambiguous).toEqual([]);
  });

  it("reports ambiguity when the number of duplicates changes", () => {
    const registry = reconcile({ version: 1, entries: {}, costs: {} }, [message(1), message(50)]).registry;
    const result = reconcile(registry, [message(1)]);
    expect(result.ambiguous).toEqual(["Save"]);
  });

  it("revives an orphaned ID when the same message returns", () => {
    const first = reconcile({ version: 1, entries: {}, costs: {} }, [
      message(1, "Save", "fp-save"),
      message(50, "Cancel", "fp-cancel"),
    ]);
    const cancelId = first.messages[1].id;
    reconcile(first.registry, [message(1, "Save", "fp-save")]);
    expect(first.registry.entries[cancelId].status).toBe("orphaned");
    const back = reconcile(first.registry, [message(1, "Save", "fp-save"), message(50, "Cancel", "fp-cancel")]);
    expect(back.messages[1].id).toBe(cancelId);
    expect(first.registry.entries[cancelId].status).toBe("active");
    expect(Object.keys(first.registry.entries)).toHaveLength(2);
  });

  it("keeps a message's ID when its component is renamed and the component order changes", () => {
    const first = reconcile({ version: 1, entries: {}, costs: {} }, [
      message(1, "Save", "fp-save"),
      { ...message(50, "Save", "fp-save"), component: "Footer" },
    ]);
    const renamed = [
      { ...message(1, "Save", "fp-save"), component: "Toolbar" },
      { ...message(50, "Save", "fp-save"), component: "Footer" },
    ];
    const second = reconcile(first.registry, renamed);
    expect(second.messages.map((m) => m.id)).toEqual(first.messages.map((m) => m.id));
    expect(second.ambiguous).toEqual([]);
  });

  it("pairs by component when the duplicates are reordered", () => {
    const first = reconcile({ version: 1, entries: {}, costs: {} }, [
      { ...message(1), component: "A" },
      { ...message(50), component: "B" },
    ]);
    const reordered = [
      { ...message(1), component: "B" },
      { ...message(50), component: "A" },
    ];
    const second = reconcile(first.registry, reordered);
    expect(second.messages[0].id).toBe(first.messages[1].id);
    expect(second.messages[1].id).toBe(first.messages[0].id);
  });

  it("keeps the fingerprint stable when the t() call moves to another component", () => {
    const code = (name: string) =>
      `import { t } from "virtual:vite-plugin-ai-auto-i18n";\nexport const ${name} = () => t("Save");\n`;
    const [before] = extractMessages(code("A"), "A.tsx");
    const [after] = extractMessages(code("Submit"), "A.tsx");
    expect(after.fingerprint).toBe(before.fingerprint);
  });

  it("prunes only orphans that have been missing longer than the retention window", () => {
    const now = Date.parse("2026-11-09T00:00:00.000Z");
    const registry = reconcile({ version: 1, entries: {}, costs: {} }, [
      message(1),
      message(20, "Cancel", "fp-cancel"),
    ]).registry;
    reconcile(registry, [message(1)]);
    const [cancel] = Object.values(registry.entries).filter((e) => e.source === "Cancel");
    expect(cancel.status).toBe("orphaned");
    cancel.lastSeen = new Date(now - 10 * 24 * 60 * 60 * 1000).toISOString();
    expect(pruneOrphans(registry, 30 * 24 * 60, now)).toEqual([]);
    cancel.lastSeen = new Date(now - 31 * 24 * 60 * 60 * 1000).toISOString();
    const removed = pruneOrphans(registry, 30 * 24 * 60, now);
    expect(removed.map((e) => e.source)).toEqual(["Cancel"]);
    expect(Object.values(registry.entries).map((e) => e.source)).toEqual(["Save"]);
    expect(pruneOrphans(registry, Infinity, now)).toEqual([]);
  });
});

describe("corrupt file handling", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "autoi18n-io-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("returns the fallback and keeps a backup of a corrupt JSON file", async () => {
    const file = path.join(dir, "catalog.json");
    await writeFile(file, "{not json");
    const warn = vi.fn();
    const value = await readJsonFile(file, { fallback: true }, warn);
    expect(value).toEqual({ fallback: true });
    expect(warn).toHaveBeenCalledTimes(1);
    const files = await readdir(dir);
    expect(files.some((f) => f.startsWith("catalog.json.corrupt-"))).toBe(true);
    expect(files).not.toContain("catalog.json");
  });

  it("loads an empty registry when the registry file is corrupt", async () => {
    const file = path.join(dir, "registry.json");
    await writeFile(file, "{bad");
    const warn = vi.fn();
    const registry: Registry = await loadRegistry(file, warn);
    expect(registry).toEqual({ version: 1, entries: {}, costs: {} });
    expect(warn).toHaveBeenCalled();
    expect((await readdir(dir)).some((f) => f.startsWith("registry.json.corrupt-"))).toBe(true);
  });

  it("loads an empty registry when the registry header has an unknown version", async () => {
    const file = path.join(dir, "registry.json");
    await writeFile(file, JSON.stringify({ version: 99, entries: {} }));
    const warn = vi.fn();
    expect(await loadRegistry(file, warn)).toEqual({ version: 1, entries: {}, costs: {} });
    expect(warn).toHaveBeenCalled();
  });

  it("keeps valid registry entries and drops invalid ones", async () => {
    const file = path.join(dir, "registry.json");
    const valid = {
      id: "msg_a",
      source: "Save",
      component: "App",
      fingerprint: "fp",
      location: "App.tsx:1",
      status: "active",
      firstSeen: "2026-01-01T00:00:00.000Z",
      lastSeen: "2026-01-01T00:00:00.000Z",
    };
    await writeFile(file, JSON.stringify({ version: 1, entries: { msg_a: valid, msg_b: { id: "msg_b" } } }));
    const warn = vi.fn();
    const registry = await loadRegistry(file, warn);
    expect(Object.keys(registry.entries)).toEqual(["msg_a"]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("msg_b"));
  });

  it("keeps valid cost records, drops invalid ones, and loads registries written before costs existed", async () => {
    const file = path.join(dir, "registry.json");
    const call = {
      id: "call_a",
      at: "2026-01-01T00:00:00.000Z",
      sourceLocale: "en",
      locale: "de",
      provider: "openai",
      model: "gpt-4o-mini",
      ids: ["msg_a"],
      inputTokens: 10,
      outputTokens: 5,
      cost: 0.00001,
    };
    await writeFile(
      file,
      JSON.stringify({ version: 1, entries: {}, costs: { call_a: call, call_b: { id: "call_b" } } }),
    );
    const warn = vi.fn();
    const registry = await loadRegistry(file, warn);
    expect(registry.costs).toEqual({ call_a: call });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("call_b"));

    await writeFile(file, JSON.stringify({ version: 1, entries: {} }));
    expect((await loadRegistry(file)).costs).toEqual({});
  });

  it("drops non-text values from a locale file", async () => {
    const file = path.join(dir, "de.json");
    await writeFile(file, JSON.stringify({ messages: { a: "Speichern", b: 3 }, sources: { a: "Save" } }));
    const warn = vi.fn();
    expect(await readLocaleFile(file, warn)).toEqual({ messages: { a: "Speichern" }, sources: { a: "Save" } });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"b"'));
  });
});

describe("locale configuration", () => {
  // Stands in for vite-i18n.config.js. Validation runs in the config hook, so `configure` runs that hook.
  const autoI18n = (options: unknown) => createAutoI18nPlugin(() => options);
  const configure = (options: unknown) => {
    const plugin = autoI18n(options) as unknown as {
      config: (c: { root: string }, env: { command: string; mode: string }) => void;
    };
    plugin.config({ root: process.cwd() }, { command: "build", mode: "test" });
  };

  it("rejects a locale that is not configured", () => {
    const plugin = autoI18n({
      locales: ["en", "de"],
      locale: "fr",
      provider: { translate: () => Promise.resolve({}) },
    }) as unknown as {
      config: (c: { root: string }, env: { command: string; mode: string }) => void;
      configResolved: (c: { root: string; command: string }) => void;
    };
    plugin.config({ root: process.cwd() }, { command: "build", mode: "test" });
    expect(() => plugin.configResolved({ root: process.cwd(), command: "build" })).toThrow(/"fr"/);
  });

  it("rejects malformed options when the config hook runs", () => {
    expect(() => configure({ locales: ["de"], localeConcurrency: NaN })).toThrow(/invalid options.*localeConcurrency/);
    expect(() => configure({ locales: "de" })).toThrow(/invalid options.*locales/);
    expect(() => configure({ locales: ["de"], localeConcurrency: 0 })).toThrow(/invalid options.*localeConcurrency/);
    expect(() => configure({ locales: ["de"], orphanRetentionMinutes: -1 })).toThrow(
      /invalid options.*orphanRetentionMinutes/,
    );
    expect(() => configure({ locales: ["de"], delivry: "build" })).toThrow(/invalid options.*delivry/);
    expect(() => configure({ locales: ["en"], directory: "" })).toThrow(/invalid options.*directory/);
  });

  it("accepts an explicit undefined and an infinite retention for optional options", () => {
    expect(() =>
      configure({ locales: ["en"], sourceLocale: undefined, orphanRetentionMinutes: Infinity, debug: undefined }),
    ).not.toThrow();
  });

  it("rejects locale values that are not BCP 47 tags, since they become file names", () => {
    expect(() => configure({ locales: ["../../package"] })).toThrow(/invalid options.*locales/);
    expect(() => configure({ locales: ["en"], sourceLocale: "../x" })).toThrow(/invalid options.*sourceLocale/);
    expect(() => configure({ locales: ["zh-Hant-TW", "en-US-u-ca-buddhist"] })).not.toThrow();
  });
});
