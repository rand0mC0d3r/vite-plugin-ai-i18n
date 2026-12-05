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

/**
 * Reads the registry and the translated locale files under `directory` and computes their statistics: registry counts,
 * per-locale translation coverage, outdated translations, orphaned keys and orphaned registry entries. Does nothing if
 * no registry exists yet. The browser shows these figures in its language list.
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
