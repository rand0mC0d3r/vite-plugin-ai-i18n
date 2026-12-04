import { existsSync } from "node:fs";

import { type ConfigEnv, loadConfigFromFile } from "vite";

import { pluginError } from "./messages.js";
import { CONFIG_FILE_NAME, configFilePath } from "./options.js";

/** Returns the raw plugin options for a Vite root, or a promise of them. Validation happens in the plugin. */
export type OptionsLoader = (root: string, env: ConfigEnv) => unknown;

const EXAMPLE = `export default {
    locales: ["en", "de"],
    sourceLocale: "en",
  };`;

/**
 * Loads `vite-i18n.config.js` from the Vite root with Vite's own config loader, so it can use `import`, `process.env`
 * and `import.meta.url` like a vite config. Missing or unloadable files throw an error that says how to fix them.
 */
export const loadI18nConfig: OptionsLoader = async (root, env) => {
  const file = configFilePath(root);
  if (!existsSync(file)) {
    throw pluginError(
      `${CONFIG_FILE_NAME} was not found in ${root}. Create it next to vite.config with the plugin options as the default export, for example:\n\n  ${EXAMPLE}\n\nThe README lists every option.`,
    );
  }
  try {
    const loaded = await loadConfigFromFile(env, file, root);
    return loaded?.config;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw pluginError(
      `could not load ${CONFIG_FILE_NAME}: ${reason}. Check the file for syntax errors and make sure it has a default export that is an object.`,
    );
  }
};
