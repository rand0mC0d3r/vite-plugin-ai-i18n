import { existsSync } from "node:fs";
import path from "node:path";

import { computeStats, type StatsReport } from "../core/stats.js";
import { loadRegistry, type LocaleFile, readLocaleFile } from "../io/store.js";
import { type CatalogOptions, consoleWarning, listLocaleFiles, resolveCatalogLocation } from "./common.js";

export interface StatsOptions extends CatalogOptions {
  /** The locale the source strings are written in. It is skipped when reading translations. Defaults to `en`. */
  sourceLocale?: string;
}

export interface StatsResult {
  registryFile: string;
  /** `false` when no registry exists yet. `report` is then absent. */
  registryFound: boolean;
  report?: StatsReport;
}

/** Reads every translated locale file (all `*.json` except the source locale and legacy `*.sources.json` sidecars). */
async function readLocales(
  localesDir: string,
  sourceLocale: string,
  onWarning: (message: string) => void,
): Promise<Record<string, LocaleFile>> {
  const targets = (await listLocaleFiles(localesDir))
    .filter((name) => !name.endsWith(".sources.json"))
    .map((name) => ({ name, locale: name.slice(0, -".json".length) }))
    .filter(({ locale }) => locale !== sourceLocale);
  const files = await Promise.all(targets.map(({ name }) => readLocaleFile(path.join(localesDir, name), onWarning)));
  return Object.fromEntries(targets.map(({ locale }, index) => [locale, files[index]]));
}

const percent = (coverage: number): string => `${(coverage * 100).toFixed(1)}%`;

/**
 * Reads the registry and the translated locale files under `directory` and computes their statistics: registry counts,
 * per-locale translation coverage, outdated translations, orphaned keys and orphaned registry entries. Does nothing if
 * no registry exists yet.
 */
export async function stats(options: StatsOptions = {}): Promise<StatsResult> {
  const { registryFile, localesDir } = resolveCatalogLocation(options);
  const onWarning = options.onWarning ?? consoleWarning;
  if (!existsSync(registryFile)) return { registryFile, registryFound: false };
  const [registry, locales] = await Promise.all([
    loadRegistry(registryFile, onWarning),
    readLocales(localesDir, options.sourceLocale ?? "en", onWarning),
  ]);
  return { registryFile, registryFound: true, report: computeStats(registry, locales) };
}

/** Renders the report as aligned plain text. Missing and outdated IDs are listed only when `verbose` is set. */
export function formatStatsReport(report: StatsReport, verbose = false): string {
  const lines: string[] = [];
  const { registry } = report;
  lines.push("Registry");
  lines.push(`  entries: ${registry.total} (${registry.active} active, ${registry.orphaned} orphaned)`);
  const components = Object.entries(registry.byComponent).sort(([a], [b]) => a.localeCompare(b));
  if (components.length)
    lines.push(`  by component: ${components.map(([name, count]) => `${name} ${count}`).join(", ")}`);

  lines.push("", "Coverage");
  if (report.averageCoverage === null) {
    lines.push("  no locale files found.");
  } else {
    const rows = [
      ["locale", "translated", "missing", "outdated", "orphaned keys", "coverage"],
      ...report.locales.map((stats) => [
        stats.locale,
        `${stats.translated}/${stats.total}`,
        String(stats.missing.length),
        String(stats.outdated.length),
        String(stats.orphanedKeys.length),
        percent(stats.coverage),
      ]),
    ];
    const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
    for (const row of rows)
      lines.push(
        "  " +
          row
            .map((cell, column) => cell.padEnd(widths[column]))
            .join("  ")
            .trimEnd(),
      );
    lines.push(`  average coverage: ${percent(report.averageCoverage)}`);
    if (verbose) {
      for (const stats of report.locales) {
        if (stats.missing.length) lines.push(`  ${stats.locale} missing: ${stats.missing.join(", ")}`);
        if (stats.outdated.length) lines.push(`  ${stats.locale} outdated: ${stats.outdated.join(", ")}`);
        if (stats.orphanedKeys.length) lines.push(`  ${stats.locale} orphaned keys: ${stats.orphanedKeys.join(", ")}`);
      }
    }
  }

  lines.push("", "Orphans");
  if (registry.orphans.length === 0) {
    lines.push("  none.");
  } else {
    for (const entry of registry.orphans) {
      lines.push(`  ${entry.id}  ${JSON.stringify(entry.source)}  ${entry.location}  last seen ${entry.lastSeen}`);
    }
  }
  return lines.join("\n");
}
