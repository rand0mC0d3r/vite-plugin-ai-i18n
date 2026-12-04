import path from "node:path";

import { ArkErrors } from "arktype";

import { pluginError } from "./messages.js";
import { optionsSchema } from "./schemas.js";
import type { ProviderConfig } from "./types.js";

/** File in the Vite root that holds every plugin option. `vite.config` only calls `autoI18n()`. */
export const CONFIG_FILE_NAME = "vite-i18n.config.js";

/** Absolute path of the options file for a Vite root. */
export function configFilePath(root: string): string {
  return path.resolve(root, CONFIG_FILE_NAME);
}

export interface AutoI18nOptions {
  locales: string[];
  sourceLocale?: string;
  /**
   * "build" (default) compiles one locale per build. "runtime" ships every catalogue and switches locale in the browser
   * via `setLocale()` from the `virtual:vite-plugin-ai-auto-i18n` module.
   */
  delivery?: "build" | "runtime";
  /** Compile this build for one locale. Defaults to sourceLocale; set AUTOI18N_LOCALE for CI matrix builds. */
  locale?: string;
  include?: string[];
  exclude?: string[];
  directory?: string;
  /**
   * One provider, or named providers such as `{ primary: "anthropic", anthropic, openai }`. The primary is tried first;
   * when it fails, messages it did not translate go to the next configured provider.
   */
  provider?: ProviderConfig;
  failOnMissingProvider?: boolean;
  onAmbiguous?: "warn" | "error";
  /**
   * Minutes an orphaned message (one no longer in the source) is kept in the registry before it is deleted. Default
   * 43200 (30 days). `0` deletes orphans on the next build; `Infinity` keeps them forever.
   */
  orphanRetentionMinutes?: number;
  /**
   * Locales translated at the same time. Default 2. The provider's `concurrency` option caps the batches in flight
   * across all locales, so the total number of parallel requests does not multiply with this value.
   */
  localeConcurrency?: number;
  /** Log each message sent to the translation provider and each translation received, with timestamps. Default false. */
  debug?: boolean;
}

/** Throws a single error listing every invalid option, so a misconfigured plugin fails at startup. */
export function validateOptions(options: unknown): asserts options is AutoI18nOptions {
  const result = optionsSchema(options);
  if (!(result instanceof ArkErrors)) return;
  const details = result.issues.map((issue) => `${issue.path.join(".") || "options"}: ${issue.message}`).join("; ");
  throw pluginError(
    `invalid options in ${CONFIG_FILE_NAME} (${details}). Fix or remove these keys; the README lists every option.`,
  );
}
