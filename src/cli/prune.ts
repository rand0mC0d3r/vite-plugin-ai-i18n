import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";

import { loadI18nConfig } from "../config-file.js";
import { debugLog } from "../debug.js";
import { DEFAULT_ORPHAN_RETENTION_MINUTES, pruneOrphans } from "../identity/registry.js";
import { loadRegistry, pruneLocaleFile, readLocaleFile, saveRegistry, writeLocaleFile } from "../io/store.js";
import { pluginMessage } from "../messages.js";
import { CONFIG_FILE_NAME, validateOptions } from "../options.js";
import { listLocaleFiles, parseCliArgs } from "./common.js";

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
): Promise<{ file: string; removed: string[] }[]> {
  const outcomes = await Promise.all(
    (await listLocaleFiles(localesDir)).map(async (name) => {
      const file = path.join(localesDir, name);
      const pruned = pruneLocaleFile(await readLocaleFile(file, (message) => console.warn(message)), activeIds);
      if (!pruned.removed.length) return undefined;
      await writeLocaleFile(file, pruned.file);
      return { file, removed: pruned.removed };
    }),
  );
  return outcomes.filter((outcome) => outcome !== undefined);
}

/**
 * Parses `--root`, `--directory`, `--retention-minutes` and `--debug` from the arguments after the script name.
 *
 * @throws If an option is unknown, lacks its value, or the retention is not a non-negative number.
 */
function parseArgs(argv: string[]) {
  const args = parseCliArgs<{ root: string; directory: string; retentionMinutes: number; debug: boolean }>(argv, {
    root: process.cwd(),
    directory: ".vite-plugin-ai-auto-i18n",
    retentionMinutes: DEFAULT_ORPHAN_RETENTION_MINUTES,
    debug: false,
  });
  if (!(args.retentionMinutes >= 0)) throw new Error("--retention-minutes must be a number of minutes, 0 or more");
  return args;
}

/**
 * Entry point for the prune CLI (`node dist/cli/prune.js`). Removes orphaned registry entries past the retention
 * window, drops their keys from every locale file, and deletes locale files for locales that are not in the plugin
 * configuration (`vite-i18n.config.js` in `--root`). The configuration must load, or nothing is changed. Does nothing
 * if no registry exists yet. Failures set `process.exitCode` to 1.
 */
async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const registryFile = path.resolve(args.root, args.directory, "registry.json");
  if (!existsSync(registryFile)) {
    console.log(pluginMessage(`no registry found at ${registryFile}; nothing to prune.`));
    return;
  }
  const config = await loadI18nConfig(args.root, { command: "build", mode: "production" });
  validateOptions(config);
  const configuredLocales = new Set([config.sourceLocale ?? "en", ...config.locales]);
  const registry = await loadRegistry(registryFile, (message) => console.warn(message));
  const removed = pruneOrphans(registry, args.retentionMinutes);
  if (removed.length) await saveRegistry(registryFile, registry);
  const activeIds = new Set(
    Object.values(registry.entries)
      .filter((entry) => entry.status === "active")
      .map((entry) => entry.id),
  );
  const localesDir = path.join(path.dirname(registryFile), "locales");
  const unconfigured = await removeUnconfiguredLocaleFiles(localesDir, configuredLocales);
  const catalogs = await pruneLocaleFiles(localesDir, activeIds);
  if (args.debug) {
    for (const entry of removed)
      debugLog(`removed ${entry.id} ${JSON.stringify(entry.source)} (last seen ${entry.lastSeen})`);
    for (const file of unconfigured) debugLog(`removed ${file}; its locale is not in ${CONFIG_FILE_NAME}`);
    for (const { file, removed: ids } of catalogs) {
      for (const id of ids) debugLog(`removed ${id} from ${file}`);
    }
  }
  console.log(
    pluginMessage(
      `removed ${removed.length} registry entries orphaned for more than ${args.retentionMinutes} minutes.`,
    ),
  );
  if (catalogs.length) console.log(pluginMessage(`removed stale keys from ${catalogs.length} locale files.`));
  if (unconfigured.length)
    console.log(pluginMessage(`removed ${unconfigured.length} locale files for locales not in ${CONFIG_FILE_NAME}.`));
}

// eslint-disable-next-line bun/no-side-effects-on-import -- CLI entry point, runs when the bin is executed
main().catch((error) => {
  console.error(pluginMessage((error as Error).message));
  process.exitCode = 1;
});
