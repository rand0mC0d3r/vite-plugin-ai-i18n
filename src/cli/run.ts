import { debugLog } from "../debug.js";
import { DEFAULT_ORPHAN_RETENTION_MINUTES } from "../identity/registry.js";
import { pluginMessage } from "../messages.js";
import { CONFIG_FILE_NAME } from "../options.js";
import { formatLanguageList } from "./browse-model.js";
import { colorEnabled, createPaint } from "./browse-style.js";
import { browse, listLanguages } from "./browse.js";
import { DEFAULT_CATALOG_DIRECTORY, parseCliArgs } from "./common.js";
import { prune } from "./prune.js";
import { formatStatsReport, stats } from "./stats.js";

const HELP_COMMANDS = new Set(["help", "--help", "-h"]);

/** The command that runs when none is given, or when the arguments start with an option. */
const DEFAULT_COMMAND = "browse";

const USAGE = `Usage: vite-i18n [command] [options]

Commands:
  prune    Remove orphaned registry entries and the locale files and keys they leave behind
  stats    Print registry counts, translation coverage and orphaned entries
  browse   Browse the translation files in an interactive terminal (default)

Options shared by every command:
  --root <dir>        Vite root that holds ${CONFIG_FILE_NAME} (default: the current directory)
  --directory <dir>   Catalogue directory, relative to --root (default: ${DEFAULT_CATALOG_DIRECTORY})

prune:
  --retention-minutes <n>  Remove orphans last seen longer ago than n minutes (default: 30 days)
  --debug                  Log every removal

stats:
  --source-locale <locale>  The source locale, skipped when reading translations (default: en)
  --json                    Print the report as JSON
  --verbose                 List missing, outdated and orphaned keys per locale

browse:
  --source-locale <locale>  The source locale, compared against (default: en)
  --list                    Print the languages and their progress instead of opening the browser`;

/** Parses `prune` options, runs the prune and prints what it removed. */
async function runPrune(args: string[]): Promise<void> {
  const options = parseCliArgs<{ root: string; directory: string; retentionMinutes: number; debug: boolean }>(args, {
    root: process.cwd(),
    directory: DEFAULT_CATALOG_DIRECTORY,
    retentionMinutes: DEFAULT_ORPHAN_RETENTION_MINUTES,
    debug: false,
  });
  if (!(options.retentionMinutes >= 0)) throw new Error("--retention-minutes must be a number of minutes, 0 or more");
  const result = await prune(options);
  if (!result.registryFound) {
    console.log(pluginMessage(`no registry found at ${result.registryFile}; nothing to prune.`));
    return;
  }
  if (options.debug) {
    for (const entry of result.removedEntries)
      debugLog(`removed ${entry.id} ${JSON.stringify(entry.source)} (last seen ${entry.lastSeen})`);
    for (const file of result.removedLocaleFiles) debugLog(`removed ${file}; its locale is not in ${CONFIG_FILE_NAME}`);
    for (const { file, removed } of result.catalogs) {
      for (const id of removed) debugLog(`removed ${id} from ${file}`);
    }
  }
  console.log(
    pluginMessage(
      `removed ${result.removedEntries.length} registry entries orphaned for more than ${options.retentionMinutes} minutes.`,
    ),
  );
  if (result.catalogs.length)
    console.log(pluginMessage(`removed stale keys from ${result.catalogs.length} locale files.`));
  if (result.removedLocaleFiles.length)
    console.log(
      pluginMessage(`removed ${result.removedLocaleFiles.length} locale files for locales not in ${CONFIG_FILE_NAME}.`),
    );
}

async function runStats(args: string[]): Promise<void> {
  const options = parseCliArgs<{
    root: string;
    directory: string;
    sourceLocale: string;
    json: boolean;
    verbose: boolean;
  }>(args, {
    root: process.cwd(),
    directory: DEFAULT_CATALOG_DIRECTORY,
    sourceLocale: "en",
    json: false,
    verbose: false,
  });
  const result = await stats(options);
  if (!result.report) {
    console.log(pluginMessage(`no registry found at ${result.registryFile}; nothing to report.`));
    return;
  }
  console.log(
    options.json ? JSON.stringify(result.report, null, 2) : formatStatsReport(result.report, options.verbose),
  );
}

async function runBrowse(args: string[]): Promise<void> {
  const options = parseCliArgs<{ root: string; directory: string; sourceLocale: string; list: boolean }>(args, {
    root: process.cwd(),
    directory: DEFAULT_CATALOG_DIRECTORY,
    sourceLocale: "en",
    list: false,
  });
  if (options.list) {
    const { localesDir, languages } = await listLanguages(options);
    if (languages.length === 0) {
      console.log(pluginMessage(`no locale files found in ${localesDir}; nothing to browse.`));
      return;
    }
    const paint = createPaint(colorEnabled(process.stdout.isTTY, process.env));
    console.log(formatLanguageList(languages, options.sourceLocale, paint).join("\n"));
    return;
  }
  const result = await browse(options);
  if (!result.opened) console.log(pluginMessage(`no locale files found in ${result.localesDir}; nothing to browse.`));
}

/**
 * Runs the `vite-i18n` command line with the arguments after the program name, and returns the exit code. Prints output
 * and errors itself. Errors are printed to stderr and give exit code 1. It never sets `process.exitCode`.
 */
export async function runCli(argv: string[]): Promise<number> {
  const [first = "", ...rest] = argv;
  const implicit = first === "" || first.startsWith("-");
  const command = implicit ? DEFAULT_COMMAND : first;
  const args = implicit ? argv : rest;
  if (HELP_COMMANDS.has(command) || args.some((arg) => arg === "--help" || arg === "-h")) {
    console.log(USAGE);
    return 0;
  }
  try {
    switch (command) {
      case "prune":
        await runPrune(args);
        return 0;
      case "stats":
        await runStats(args);
        return 0;
      case "browse":
        await runBrowse(args);
        return 0;
      default:
        console.error(pluginMessage(`unknown command "${command}"`));
        console.error(USAGE);
        return 1;
    }
  } catch (error) {
    console.error(pluginMessage((error as Error).message));
    return 1;
  }
}
