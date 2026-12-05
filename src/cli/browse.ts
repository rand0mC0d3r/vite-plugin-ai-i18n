import path from "node:path";

import { loadRegistry, readLocaleFile } from "../io/store.js";
import { type CostSummary, summarizeCosts } from "./browse-costs.js";
import { createInspector } from "./browse-inspect.js";
import { type Inspector, type Language, type PruneNotice, unavailableNotice, withSourceText } from "./browse-model.js";
import { type BrowserData, runBrowser, type TerminalInput, type TerminalOutput } from "./browse-terminal.js";
import { type CatalogOptions, consoleWarning, listLocaleFiles, resolveCatalogLocation } from "./common.js";
import { planPrune, prune } from "./prune.js";
import { stats } from "./stats.js";
import { translate } from "./translate.js";

export interface LanguageListing {
  localesDir: string;
  /** Every locale file, the source language included, sorted by locale. Empty when there are no locale files. */
  languages: Language[];
}

export interface LanguageOptions extends CatalogOptions {
  /** The locale the source strings are written in. Defaults to `en`. */
  sourceLocale?: string;
}

export interface BrowseOptions extends LanguageOptions {
  /** The terminal to read keys from. Defaults to `process.stdin`. */
  input?: TerminalInput;
  /** The terminal to draw on. Defaults to `process.stdout`. */
  output?: TerminalOutput;
}

export interface BrowseResult {
  localesDir: string;
  /** `false` when there are no locale files to browse. The browser is then not opened. */
  opened: boolean;
}

/**
 * Reads every locale file in the catalogue directory, the source language included, sorted by locale. Skips
 * `*.sources.json` sidecars. The source language's text is attached for comparison.
 */
export async function listLanguages(options: LanguageOptions = {}): Promise<LanguageListing> {
  const { localesDir } = resolveCatalogLocation(options);
  const onWarning = options.onWarning ?? consoleWarning;
  const names = (await listLocaleFiles(localesDir)).filter((name) => !name.endsWith(".sources.json")).sort();
  const files = await Promise.all(names.map((name) => readLocaleFile(path.join(localesDir, name), onWarning)));
  const languages = names.map((name, index) => ({ locale: name.slice(0, -".json".length), file: files[index] }));
  return { localesDir, languages: withSourceText(languages, options.sourceLocale ?? "en") };
}

/**
 * Opens the interactive browser over the translation files. Move between the files and compare two of them side by
 * side. Before the list opens, it reports what `prune` would remove, and x in the list prunes after confirmation. t
 * runs {@link translate} on every missing message, and c shows the AI costs recorded in the registry. Needs an
 * interactive terminal for both input and output. Use {@link listLanguages} to read the languages without one.
 *
 * @throws If there is no interactive terminal, or the registry cannot be read.
 */
export async function browse(options: BrowseOptions = {}): Promise<BrowseResult> {
  const { localesDir, languages } = await listLanguages(options);
  if (languages.length === 0) return { localesDir, opened: false };
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  if (input.isTTY !== true || output.isTTY !== true) {
    throw new Error(
      "browse needs an interactive terminal; use listLanguages(), or `vite-i18n browse --list`, to print the languages instead.",
    );
  }
  const [{ inspector, costs }, notice, { report }] = await Promise.all([
    readRegistryView(options),
    evaluatePrune(options),
    stats(options),
  ]);
  await runBrowser(languages, options.sourceLocale ?? "en", {
    input,
    output,
    inspector,
    notice,
    report,
    costs,
    prune: async () => {
      await prune(options);
      return readBrowserData(options);
    },
    translate: async () => {
      const status = await translate(options).then(
        ({ changedLocales, warnings }) => translationStatus(changedLocales, warnings),
        (error: unknown) => `Translation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { ...(await readBrowserData(options)), status };
    },
  });
  return { localesDir, opened: true };
}

/** Describes a finished translation run in one line: what changed, and the first warning if there was one. */
function translationStatus(changedLocales: string[], warnings: string[]): string {
  const outcome =
    changedLocales.length > 0 ? `Translated ${changedLocales.join(", ")}.` : "Translations are up to date.";
  return warnings.length > 0 ? `${outcome} ${warnings[0]}` : outcome;
}

/** Reads the registry that the details pane and the costs report are drawn from. */
async function readRegistryView(options: CatalogOptions): Promise<{ inspector: Inspector; costs: CostSummary }> {
  const { registryFile, root } = resolveCatalogLocation(options);
  const registry = await loadRegistry(registryFile, options.onWarning ?? consoleWarning);
  return {
    inspector: createInspector(registry.entries, root),
    costs: summarizeCosts(Object.values(registry.costs)),
  };
}

/** Works out what `prune` would remove. A failure, such as an invalid configuration, is returned as the notice. */
async function evaluatePrune(options: CatalogOptions): Promise<PruneNotice> {
  try {
    const { removedEntries, unconfiguredFiles, catalogs } = await planPrune(options);
    return {
      status: "ready",
      summary: {
        orphanedEntries: removedEntries.length,
        staleKeys: catalogs.reduce((total, catalog) => total + catalog.removed.length, 0),
        unconfiguredFiles: unconfiguredFiles.length,
      },
    };
  } catch (error) {
    return unavailableNotice(error);
  }
}

/** Reads everything the browser shows, after the catalogue has changed. */
async function readBrowserData(options: BrowseOptions): Promise<BrowserData> {
  const [{ languages }, { inspector, costs }, notice, { report }] = await Promise.all([
    listLanguages(options),
    readRegistryView(options),
    evaluatePrune(options),
    stats(options),
  ]);
  return { languages, inspector, notice, report, costs };
}
