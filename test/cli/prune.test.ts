import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { planPrune, prune } from "../../src/cli/prune.js";
import type { Registry, RegistryEntry } from "../../src/types.js";

const OLD = "2020-01-01T00:00:00.000Z";
const RECENT = new Date().toISOString();

function entry(id: string, status: RegistryEntry["status"], lastSeen: string): RegistryEntry {
  return {
    id,
    source: `text ${id}`,
    component: "App",
    location: "src/a.tsx:1",
    status,
    firstSeen: OLD,
    lastSeen,
    fingerprint: id,
  };
}

describe("prune", () => {
  let root: string;
  let outDir: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "autoi18n-prune-"));
    outDir = path.join(root, ".vite-plugin-ai-auto-i18n");
    await mkdir(path.join(outDir, "locales"), { recursive: true });
    await writeFile(
      path.join(root, "vite-i18n.config.js"),
      `export default { locales: ["en", "de"], sourceLocale: "en" };\n`,
    );
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("reports no registry and creates nothing when none exists", async () => {
    const result = await prune({ root });
    expect(result.registryFound).toBe(false);
    expect(result.removedEntries).toEqual([]);
    expect(existsSync(path.join(outDir, "registry.json"))).toBe(false);
  });

  it("removes orphans past retention, keeps active and recent orphans, and strips stale locale keys", async () => {
    const registry: Registry = {
      version: 1,
      costs: {},
      entries: {
        keep: entry("keep", "active", RECENT),
        recent: entry("recent", "orphaned", RECENT),
        gone: entry("gone", "orphaned", OLD),
      },
    };
    await writeFile(path.join(outDir, "registry.json"), JSON.stringify(registry));
    await writeFile(
      path.join(outDir, "locales", "de.json"),
      JSON.stringify({ messages: { keep: "A", recent: "B", gone: "C" }, sources: { gone: "C-src", keep: "A-src" } }),
    );
    await writeFile(path.join(outDir, "locales", "notes.txt"), "ignored");

    const result = await prune({ root });

    expect(result.registryFound).toBe(true);
    expect(result.removedEntries.map((removed) => removed.id)).toEqual(["gone"]);
    expect(result.catalogs).toHaveLength(1);
    expect(result.catalogs[0].file).toBe(path.join(outDir, "locales", "de.json"));
    expect(result.catalogs[0].removed.sort()).toEqual(["gone", "recent"]);
    expect(result.removedLocaleFiles).toEqual([]);

    const saved = JSON.parse(await readFile(path.join(outDir, "registry.json"), "utf8")) as Registry;
    expect(Object.keys(saved.entries)).toEqual(["keep", "recent"]);
    const locale = JSON.parse(await readFile(path.join(outDir, "locales", "de.json"), "utf8")) as {
      messages: unknown;
      sources: unknown;
    };
    expect(locale.messages).toEqual({ keep: "A" });
    expect(locale.sources).toEqual({ keep: "A-src" });
    expect(await readFile(path.join(outDir, "locales", "notes.txt"), "utf8")).toBe("ignored");
  });

  it("plans the same removals as prune without writing any file", async () => {
    const registryBefore = JSON.stringify({
      version: 1,
      entries: { keep: entry("keep", "active", RECENT), gone: entry("gone", "orphaned", OLD) },
    });
    const localeBefore = JSON.stringify({ messages: { keep: "A", gone: "C" }, sources: {} });
    await writeFile(path.join(outDir, "registry.json"), registryBefore);
    await writeFile(path.join(outDir, "locales", "de.json"), localeBefore);
    await writeFile(path.join(outDir, "locales", "ro.json"), JSON.stringify({ messages: {}, sources: {} }));

    const plan = await planPrune({ root });

    expect(plan.removedEntries.map((removed) => removed.id)).toEqual(["gone"]);
    expect(plan.registry?.entries).not.toHaveProperty("gone");
    expect(plan.unconfiguredFiles).toEqual([path.join(outDir, "locales", "ro.json")]);
    expect(plan.catalogs.map(({ file, removed, pruned }) => ({ file, removed, messages: pruned.messages }))).toEqual([
      { file: path.join(outDir, "locales", "de.json"), removed: ["gone"], messages: { keep: "A" } },
    ]);
    expect(await readFile(path.join(outDir, "registry.json"), "utf8")).toBe(registryBefore);
    expect(await readFile(path.join(outDir, "locales", "de.json"), "utf8")).toBe(localeBefore);
    expect(existsSync(path.join(outDir, "locales", "ro.json"))).toBe(true);
  });

  it("plans nothing when there is no registry", async () => {
    const plan = await planPrune({ root });
    expect(plan).toEqual({
      registryFile: path.join(outDir, "registry.json"),
      registry: undefined,
      removedEntries: [],
      unconfiguredFiles: [],
      catalogs: [],
    });
  });

  it("leaves the registry and locale files alone when nothing is past retention", async () => {
    const registryBefore = JSON.stringify({ version: 1, entries: { keep: entry("keep", "active", OLD) } });
    const localeBefore = JSON.stringify({ messages: { keep: "A" }, sources: {} });
    await writeFile(path.join(outDir, "registry.json"), registryBefore);
    await writeFile(path.join(outDir, "locales", "de.json"), localeBefore);

    const result = await prune({ root });

    expect(result.removedEntries).toEqual([]);
    expect(result.catalogs).toEqual([]);
    expect(await readFile(path.join(outDir, "registry.json"), "utf8")).toBe(registryBefore);
    expect(await readFile(path.join(outDir, "locales", "de.json"), "utf8")).toBe(localeBefore);
  });

  it("honours directory and retentionMinutes", async () => {
    const custom = path.join(root, "i18n");
    await mkdir(custom, { recursive: true });
    const registry: Registry = {
      version: 1,
      costs: {},
      entries: { gone: entry("gone", "orphaned", new Date(Date.now() - 5 * 60_000).toISOString()) },
    };
    await writeFile(path.join(custom, "registry.json"), JSON.stringify(registry));

    const result = await prune({ root, directory: "i18n", retentionMinutes: 1 });

    expect(result.registryFile).toBe(path.join(custom, "registry.json"));
    expect(result.removedEntries.map((removed) => removed.id)).toEqual(["gone"]);
    const saved = JSON.parse(await readFile(path.join(custom, "registry.json"), "utf8")) as Registry;
    expect(saved.entries).toEqual({});
  });

  it("deletes locale files for locales that are no longer configured and keeps the source locale", async () => {
    await writeFile(
      path.join(root, "vite-i18n.config.js"),
      `export default { locales: ["de"], sourceLocale: "en" };\n`,
    );
    await writeFile(path.join(outDir, "registry.json"), JSON.stringify({ version: 1, entries: {} }));
    for (const locale of ["en", "de", "ro"]) {
      await writeFile(path.join(outDir, "locales", `${locale}.json`), JSON.stringify({ messages: {}, sources: {} }));
    }

    const result = await prune({ root });

    expect(result.removedLocaleFiles).toEqual([path.join(outDir, "locales", "ro.json")]);
    expect(existsSync(path.join(outDir, "locales", "ro.json"))).toBe(false);
    expect(existsSync(path.join(outDir, "locales", "en.json"))).toBe(true);
    expect(existsSync(path.join(outDir, "locales", "de.json"))).toBe(true);
  });

  it("reads the configuration and locales from root", async () => {
    const app = path.join(root, "app");
    const appOut = path.join(app, ".vite-plugin-ai-auto-i18n");
    await mkdir(path.join(appOut, "locales"), { recursive: true });
    await writeFile(path.join(app, "vite-i18n.config.js"), `export default { locales: ["de"], sourceLocale: "en" };\n`);
    await writeFile(path.join(appOut, "registry.json"), JSON.stringify({ version: 1, entries: {} }));
    await writeFile(path.join(appOut, "locales", "de.json"), JSON.stringify({ messages: {}, sources: {} }));
    await writeFile(path.join(appOut, "locales", "ro.json"), JSON.stringify({ messages: {}, sources: {} }));

    const result = await prune({ root: app });

    expect(result.removedLocaleFiles).toEqual([path.join(appOut, "locales", "ro.json")]);
    expect(existsSync(path.join(appOut, "locales", "de.json"))).toBe(true);
  });

  it("changes nothing and throws when vite-i18n.config.js is missing", async () => {
    await rm(path.join(root, "vite-i18n.config.js"));
    await writeFile(path.join(outDir, "registry.json"), JSON.stringify({ version: 1, entries: {} }));
    await writeFile(path.join(outDir, "locales", "ro.json"), JSON.stringify({ messages: {}, sources: {} }));

    await expect(prune({ root })).rejects.toThrow("vite-i18n.config.js was not found");
    expect(existsSync(path.join(outDir, "locales", "ro.json"))).toBe(true);
  });

  it.each([[-1], [Number.NaN]])("rejects retentionMinutes %s", async (retentionMinutes) => {
    await writeFile(path.join(outDir, "registry.json"), JSON.stringify({ version: 1, entries: {} }));
    await expect(prune({ root, retentionMinutes })).rejects.toThrow(
      "retentionMinutes must be a number of minutes, 0 or more",
    );
  });
});
