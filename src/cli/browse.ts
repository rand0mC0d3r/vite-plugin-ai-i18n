import path from "node:path";

import { loadRegistry, readLocaleFile } from "../io/store.js";
import { pluginMessage } from "../messages.js";
import { createInspector } from "./browse-inspect.js";
import { formatLanguageList, type Language, withSourceText } from "./browse-model.js";
import { colorEnabled, createPaint } from "./browse-style.js";
import { runBrowser } from "./browse-terminal.js";
import { listLocaleFiles, parseCliArgs } from "./common.js";

/**
 * Parses `--directory`, `--source-locale` and `--list` from the arguments after the script name.
 *
 * @throws If an option is unknown or lacks its value.
 */
function parseArgs(argv: string[]) {
  return parseCliArgs<{ directory: string; sourceLocale: string; list: boolean }>(argv, {
    directory: ".vite-plugin-ai-auto-i18n",
    sourceLocale: "en",
    list: false,
  });
}

/**
 * Reads every locale file in `localesDir`, the source language included, sorted by locale. Skips `*.sources.json`
 * sidecars.
 */
async function readLanguages(localesDir: string): Promise<Language[]> {
  const names = (await listLocaleFiles(localesDir)).filter((name) => !name.endsWith(".sources.json")).sort();
  const files = await Promise.all(
    names.map((name) => readLocaleFile(path.join(localesDir, name), (message) => console.warn(message))),
  );
  return names.map((name, index) => ({ locale: name.slice(0, -".json".length), file: files[index] }));
}

/**
 * Entry point for the browse CLI (`bun run browse`). Lets you move between the translation files and compare two of
 * them side by side. `--list` prints the languages and their progress instead, and works without a terminal. Failures
 * set `process.exitCode` to 1.
 */
async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const localesDir = path.resolve(process.cwd(), args.directory, "locales");
  const languages = withSourceText(await readLanguages(localesDir), args.sourceLocale);
  if (languages.length === 0) {
    console.log(pluginMessage(`no locale files found in ${localesDir}; nothing to browse.`));
    return;
  }
  if (args.list) {
    const paint = createPaint(colorEnabled(process.stdout.isTTY, process.env));
    console.log(formatLanguageList(languages, args.sourceLocale, paint).join("\n"));
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("browse needs an interactive terminal; pass --list to print the languages instead.");
  }
  const registryFile = path.resolve(process.cwd(), args.directory, "registry.json");
  const registry = await loadRegistry(registryFile, (message) => console.warn(message));
  await runBrowser(languages, args.sourceLocale, {
    input: process.stdin,
    output: process.stdout,
    inspector: createInspector(registry.entries),
  });
}

// eslint-disable-next-line bun/no-side-effects-on-import -- CLI entry point, runs when the bin is executed
main().catch((error) => {
  console.error(pluginMessage((error as Error).message));
  process.exitCode = 1;
});
