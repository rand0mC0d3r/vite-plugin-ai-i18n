import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";

import { loadI18nConfig } from "../config-file.js";
import { DEFAULT_ORPHAN_RETENTION_MINUTES, pruneOrphans } from "../identity/registry.js";
import { loadRegistry, pruneLocaleFile, readLocaleFile, saveRegistry, writeLocaleFile } from "../io/store.js";
import { validateOptions } from "../options.js";
import type { RegistryEntry } from "../types.js";
import { type CatalogOptions, consoleWarning, listLocaleFiles, resolveCatalogLocation } from "./common.js";

export interface PruneOptions extends CatalogOptions {
  /** Orphans last seen longer ago than this many minutes are removed. Defaults to 30 days. */
  retentionMinutes?: number;
}

export interface PruneResult {
  registryFile: string;
  /** `false` when no registry exists yet. Nothing is changed in that case. */
  registryFound: boolean;
  /** Registry entries removed because they were orphaned past the retention window. */
  removedEntries: RegistryEntry[];
  /** Locale files deleted because their locale is not in the configuration. */
  removedLocaleFiles: string[];
  /** Locale files whose stale keys were removed, with those keys. */
  catalogs: { file: string; removed: string[] }[];
}

/**
 * Deletes every locale file whose locale is not in `configuredLocales`, so a language removed from the configuration
 * loses its catalogue. Returns the paths of the deleted files.
 */
async function removeUnconfiguredLocaleFiles(localesDir: string, configuredLocales: Set<string>): Promise<string[]> {
  const removed: string[] = [];
  for (const name of await listLocaleFiles(localesDir)) {
    if (configuredLocales.has(path.basename(name, ".json"))) continue;
    const file = path.join(localesDir, name);
    await rm(file);
    removed.push(file);
  }
  return removed;
}

/** Drops keys for inactive registry ids from every locale file, in both `messages` and `sources`. */
async function pruneLocaleFiles(
  localesDir: string,
  activeIds: Set<string>,
  onWarning: (message: string) => void,
): Promise<{ file: string; removed: string[] }[]> {
  const outcomes = await Promise.all(
    (await listLocaleFiles(localesDir)).map(async (name) => {
      const file = path.join(localesDir, name);
      const pruned = pruneLocaleFile(await readLocaleFile(file, onWarning), activeIds);
      if (!pruned.removed.length) return undefined;
      await writeLocaleFile(file, pruned.file);
      return { file, removed: pruned.removed };
    }),
  );
  return outcomes.filter((outcome) => outcome !== undefined);
}

/**
 * Removes orphaned registry entries past the retention window, drops their keys from every locale file, and deletes
 * locale files for locales that are not in the plugin configuration (`vite-i18n.config.js` in `root`). The
 * configuration must load, or nothing is changed. Does nothing if no registry exists yet.
 *
 * @throws If the configuration is missing or invalid, or the retention is not a number of minutes, 0 or more.
 */
export async function prune(options: PruneOptions = {}): Promise<PruneResult> {
  const { registryFile, localesDir, root } = resolveCatalogLocation(options);
  const onWarning = options.onWarning ?? consoleWarning;
  if (!existsSync(registryFile)) {
    return { registryFile, registryFound: false, removedEntries: [], removedLocaleFiles: [], catalogs: [] };
  }
  const retentionMinutes = options.retentionMinutes ?? DEFAULT_ORPHAN_RETENTION_MINUTES;
  if (!(retentionMinutes >= 0)) throw new Error("retentionMinutes must be a number of minutes, 0 or more");
  const config = await loadI18nConfig(root, { command: "build", mode: "production" });
  validateOptions(config);
  const configuredLocales = new Set([config.sourceLocale ?? "en", ...config.locales]);
  const registry = await loadRegistry(registryFile, onWarning);
  const removedEntries = pruneOrphans(registry, retentionMinutes);
  if (removedEntries.length) await saveRegistry(registryFile, registry);
  const activeIds = new Set(
    Object.values(registry.entries)
      .filter((entry) => entry.status === "active")
      .map((entry) => entry.id),
  );
  const removedLocaleFiles = await removeUnconfiguredLocaleFiles(localesDir, configuredLocales);
  const catalogs = await pruneLocaleFiles(localesDir, activeIds, onWarning);
  return { registryFile, registryFound: true, removedEntries, removedLocaleFiles, catalogs };
}
