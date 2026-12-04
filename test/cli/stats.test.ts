import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatStatsReport, stats } from "../../src/cli/stats.js";
import type { StatsReport } from "../../src/core/stats.js";
import type { Registry, RegistryEntry } from "../../src/types.js";

const OLD = "2020-01-01T00:00:00.000Z";
const OLDER = "2019-01-01T00:00:00.000Z";

function entry(id: string, overrides: Partial<RegistryEntry> = {}): RegistryEntry {
  return {
    id,
    source: `text ${id}`,
    component: "App",
    location: "src/a.tsx:1",
    status: "active",
    firstSeen: OLD,
    lastSeen: OLD,
    fingerprint: id,
    ...overrides,
  };
}

describe("stats", () => {
  let root: string;
  let outDir: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "autoi18n-stats-"));
    outDir = path.join(root, ".vite-plugin-ai-auto-i18n");
    await mkdir(path.join(outDir, "locales"), { recursive: true });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("reports no registry and no report when none exists", async () => {
    const result = await stats({ root });
    expect(result.registryFound).toBe(false);
    expect(result.report).toBeUndefined();
  });

  it("computes registry counts, per-locale coverage and orphans", async () => {
    const registry: Registry = {
      version: 1,
      entries: {
        a: entry("a", { component: "Header" }),
        b: entry("b", { component: "Header" }),
        c: entry("c", { component: "Footer" }),
        gone: entry("gone", { status: "orphaned", lastSeen: OLDER }),
      },
    };
    await writeFile(path.join(outDir, "registry.json"), JSON.stringify(registry));
    await writeFile(
      path.join(outDir, "locales", "de.json"),
      JSON.stringify({
        messages: { a: "Hallo", b: "Attr", stale: "Alt" },
        sources: { a: "text a", b: "old b", stale: "x" },
      }),
    );

    const { report } = await stats({ root });

    expect(report?.registry).toMatchObject({ total: 4, active: 3, orphaned: 1, byComponent: { Header: 2, Footer: 1 } });
    expect(report?.registry.orphans.map((orphan) => orphan.id)).toEqual(["gone"]);
    expect(report?.locales).toEqual([
      {
        locale: "de",
        translated: 2,
        total: 3,
        coverage: 2 / 3,
        missing: ["c"],
        outdated: ["b"],
        orphanedKeys: ["stale"],
      },
    ]);
    expect(report?.averageCoverage).toBe(2 / 3);
  });

  it("skips the source locale, legacy sidecars and non-JSON files", async () => {
    await writeFile(path.join(outDir, "registry.json"), JSON.stringify({ version: 1, entries: { a: entry("a") } }));
    await writeFile(path.join(outDir, "locales", "en.json"), JSON.stringify({ messages: {}, sources: {} }));
    await writeFile(path.join(outDir, "locales", "de.json.sources.json"), JSON.stringify({}));
    await writeFile(path.join(outDir, "locales", "notes.txt"), "ignored");

    const { report } = await stats({ root });

    expect(report?.locales).toEqual([]);
    expect(report?.averageCoverage).toBeNull();
  });

  it("honours directory and sourceLocale", async () => {
    const custom = path.join(root, "i18n");
    await mkdir(path.join(custom, "locales"), { recursive: true });
    await writeFile(path.join(custom, "registry.json"), JSON.stringify({ version: 1, entries: { a: entry("a") } }));
    await writeFile(
      path.join(custom, "locales", "de.json"),
      JSON.stringify({ messages: { a: "Hallo" }, sources: { a: "text a" } }),
    );
    await writeFile(path.join(custom, "locales", "en-GB.json"), JSON.stringify({ messages: {}, sources: {} }));

    const { registryFile, report } = await stats({ root, directory: "i18n", sourceLocale: "en-GB" });

    expect(registryFile).toBe(path.join(custom, "registry.json"));
    expect(report?.locales.map((locale) => locale.locale)).toEqual(["de"]);
    expect(report?.locales[0].coverage).toBe(1);
  });

  it("passes invalid locale file contents to onWarning and drops them", async () => {
    await writeFile(path.join(outDir, "registry.json"), JSON.stringify({ version: 1, entries: { a: entry("a") } }));
    await writeFile(path.join(outDir, "locales", "de.json"), "{not json");
    const onWarning = vi.fn();

    const { report } = await stats({ root, onWarning });

    expect(onWarning).toHaveBeenCalled();
    expect(report?.locales).toHaveLength(1);
  });
});

describe("formatStatsReport", () => {
  const report: StatsReport = {
    registry: {
      total: 4,
      active: 3,
      orphaned: 1,
      byComponent: { Header: 2, Footer: 1 },
      orphans: [entry("gone", { status: "orphaned", lastSeen: OLDER })],
    },
    locales: [
      {
        locale: "de",
        translated: 2,
        total: 3,
        coverage: 2 / 3,
        missing: ["c"],
        outdated: ["b"],
        orphanedKeys: ["stale"],
      },
    ],
    averageCoverage: 2 / 3,
  };

  it("prints registry counts, a coverage table and orphans", () => {
    const text = formatStatsReport(report);
    expect(text).toContain("entries: 4 (3 active, 1 orphaned)");
    expect(text).toContain("by component: Footer 1, Header 2");
    expect(text).toMatch(/locale\s+translated\s+missing\s+outdated\s+orphaned keys\s+coverage/);
    expect(text).toMatch(/de\s+2\/3\s+1\s+1\s+1\s+66\.7%/);
    expect(text).toContain("average coverage: 66.7%");
    expect(text).toContain(`gone  "text gone"  src/a.tsx:1  last seen ${OLDER}`);
    expect(text).not.toContain("de missing:");
  });

  it("lists missing, outdated and orphaned keys per locale when verbose", () => {
    const text = formatStatsReport(report, true);
    expect(text).toContain("de missing: c");
    expect(text).toContain("de outdated: b");
    expect(text).toContain("de orphaned keys: stale");
  });

  it("reports no locale files and no orphans when there is nothing to show", () => {
    const text = formatStatsReport({
      registry: { total: 0, active: 0, orphaned: 0, byComponent: {}, orphans: [] },
      locales: [],
      averageCoverage: null,
    });
    expect(text).toContain("entries: 0 (0 active, 0 orphaned)");
    expect(text).not.toContain("by component:");
    expect(text).toContain("no locale files found.");
    expect(text).not.toContain("average coverage");
    expect(text).toContain("Orphans\n  none.");
  });
});
