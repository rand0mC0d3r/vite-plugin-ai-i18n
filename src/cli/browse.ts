import path from "node:path";

import { loadRegistry, readLocaleFile } from "../io/store.js";
import { createInspector } from "./browse-inspect.js";
import { type Language, withSourceText } from "./browse-model.js";
import { runBrowser, type TerminalInput, type TerminalOutput } from "./browse-terminal.js";
import { type CatalogOptions, consoleWarning, listLocaleFiles, resolveCatalogLocation } from "./common.js";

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
 * side. Needs an interactive terminal for both input and output. Use {@link listLanguages} to read the languages without
 * one.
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
  const { registryFile, root } = resolveCatalogLocation(options);
  const registry = await loadRegistry(registryFile, options.onWarning ?? consoleWarning);
  await runBrowser(languages, options.sourceLocale ?? "en", {
    input,
    output,
    inspector: createInspector(registry.entries, root),
  });
  return { localesDir, opened: true };
}
