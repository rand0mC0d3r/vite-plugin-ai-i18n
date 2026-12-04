import path from "node:path";

import type { Plugin, ResolvedConfig, ViteDevServer } from "vite";

import { MODULE_SCOPE } from "./compiler/extract.js";
import { RUNTIME_MODULE, transformSource } from "./compiler/transform.js";
import { hashContent } from "./io/files.js";
import { type AutoI18nOptions, validateOptions } from "./options.js";
import { reporterFor, Syncer } from "./sync.js";
import { createRuntimeModule } from "./virtual/runtime.js";

/** HMR event name that carries updated catalogues to the browser in dev. */
const UPDATE_EVENT = "vite-plugin-ai-auto-i18n:update";
/** Delay before a burst of file add/remove events triggers one re-index. */
const WATCH_DEBOUNCE_MS = 150;
/** Id of the runtime module as Vite stores it after resolveId. */
const RUNTIME_MODULE_ID = `\0${RUNTIME_MODULE}`;

export type { AutoI18nOptions } from "./options.js";

/**
 * Vite plugin that extracts translatable strings from source files, translates them and serves the catalogues. Options
 * are validated and the provider is resolved immediately, so a bad configuration throws before the build starts.
 *
 * @example
 *   import autoI18n from "vite-plugin-ai-i18n";
 *   export default defineConfig({ plugins: [autoI18n({ locales: ["en", "de"] })] });
 */
export default function autoI18n(options: AutoI18nOptions): Plugin {
  validateOptions(options);
  const syncer = new Syncer(options);
  const { state } = syncer;
  const sourceLocale = syncer.sourceLocale;
  let config: ResolvedConfig;

  let server: ViteDevServer | undefined;
  let watchTimer: ReturnType<typeof setTimeout> | undefined;
  /** Whether the runtime module last handed to Vite was built with page reloads on locale switch. */
  let servedReloadOnSwitch = false;

  /**
   * Runtime delivery with a `t()` call at module scope needs the locale known before any module runs, and a reload on
   * switch, because that text is translated once at import time.
   */
  function needsReloadOnSwitch(): boolean {
    if (syncer.delivery !== "runtime") return false;
    for (const messages of state.fileMessages.values()) {
      if (messages.some((message) => message.component === MODULE_SCOPE)) return true;
    }
    return false;
  }

  /** Sends the catalogues that changed to the browser over HMR, so a dev page updates without a reload. */
  function pushCatalogs(locales: string[]): void {
    if (!locales.length) return;
    server?.ws.send({
      type: "custom",
      event: UPDATE_EVENT,
      data: { catalogs: Object.fromEntries(locales.map((locale) => [locale, state.catalogs.get(locale)])) },
    });
  }

  /**
   * The runtime module is generated once and cached by Vite. When a sync adds or removes module-scope messages, the
   * cached copy is stale, so it is dropped and the page reloads to fetch it again.
   */
  function reloadIfRuntimeModeChanged(): void {
    if (!server || needsReloadOnSwitch() === servedReloadOnSwitch) return;
    const runtimeModule = server.moduleGraph.getModuleById(RUNTIME_MODULE_ID);
    if (runtimeModule) server.moduleGraph.invalidateModule(runtimeModule);
    server.ws.send({ type: "full-reload" });
  }

  /** Runs a sync and pushes the result to the browser. Errors are logged, not thrown, because this runs from a watcher. */
  async function retranslate(changedFile?: string): Promise<void> {
    try {
      pushCatalogs(await syncer.runSync(reporterFor(config.logger), changedFile));
      reloadIfRuntimeModeChanged();
    } catch (error) {
      config.logger.error(`vite-plugin-ai-auto-i18n: re-translation failed: ${(error as Error).message}`);
    }
  }

  // A burst of added or removed files (for example a git checkout) causes one re-index instead of one per file.
  function scheduleRetranslate(): void {
    clearTimeout(watchTimer);
    watchTimer = setTimeout(() => void retranslate(), WATCH_DEBOUNCE_MS);
  }

  return {
    name: "vite-plugin-ai-auto-i18n",
    enforce: "pre",
    configResolved(resolved) {
      config = resolved;
      syncer.attach(resolved);
      const selected = syncer.selectedLocale();
      if (selected !== sourceLocale && !options.locales.includes(selected)) {
        throw new Error(
          `vite-plugin-ai-auto-i18n: locale "${selected}" is not one of the configured locales (${options.locales.join(", ")}).`,
        );
      }
    },
    resolveId(id) {
      if (id === RUNTIME_MODULE) return `\0${RUNTIME_MODULE}`;
      return undefined;
    },
    load(id) {
      if (id !== RUNTIME_MODULE_ID) return undefined;
      servedReloadOnSwitch = needsReloadOnSwitch();
      return createRuntimeModule(state.catalogFiles, sourceLocale, servedReloadOnSwitch);
    },
    configureServer(devServer) {
      server = devServer;
      // Adding or removing a file cannot go through handleHotUpdate, so re-index here.
      devServer.watcher.on("add", (file) => {
        if (syncer.isSourceCandidate(file)) scheduleRetranslate();
      });
      devServer.watcher.on("unlink", (file) => {
        if (state.fileMessages.has(file)) scheduleRetranslate();
      });
    },
    closeBundle() {
      clearTimeout(watchTimer);
    },
    async buildStart() {
      await syncer.sync({ info: (m) => this.info(m), warn: (m) => this.warn(m), error: (m) => this.error(m) });
    },
    async transform(code, id) {
      const file = id.split("?")[0];
      if (!state.fileMessages.has(file)) return null;
      // Hashed once: the same hash decides whether the index is stale and whether the messages still fit this code.
      const codeHash = hashContent(code);
      if (codeHash !== state.hashOf(file)) {
        // The file changed after it was indexed, e.g. the watcher has not fired yet; re-index once.
        await syncer.runSync(reporterFor(config.logger), file);
      }
      const messages = state.fileMessages.get(file);
      if (!messages || codeHash !== state.hashOf(file)) {
        if (!state.warnedFiles.has(file)) {
          state.warnedFiles.add(file);
          this.warn(
            `vite-plugin-ai-auto-i18n: ${file} changed while it was being indexed; its messages are left untranslated.`,
          );
        }
        return null;
      }
      // A module with no messages comes out unchanged, so there is nothing to transform.
      if (messages.length === 0) return null;
      const locale = syncer.isServing() ? sourceLocale : syncer.selectedLocale();
      // The dev server always uses source maps; a build only needs them when Vite writes sourcemaps.
      const withMap = syncer.isServing() || Boolean(config.build.sourcemap);
      const result = transformSource(
        code,
        file,
        messages,
        locale,
        state.catalogs.get(locale) ?? {},
        syncer.delivery === "runtime",
        sourceLocale,
        withMap,
      );
      return { code: result.code, map: result.map };
    },
    async handleHotUpdate({ file }) {
      // Catalogue writes must not trigger a reload; the new data is pushed over the custom event instead.
      if (file.startsWith(syncer.localesDir() + path.sep)) return [];
      if (!state.fileMessages.has(file)) return undefined;
      await retranslate(file);
      return undefined;
    },
  };
}

export { PartialTranslationError } from "./errors.js";
export { FallbackProvider, resolveProvider } from "./ai/fallback.js";
export { OpenAICompatibleProvider } from "./ai/openai.js";
export type { OpenAICompatibleOptions } from "./ai/openai.js";
export { AnthropicProvider } from "./ai/anthropic.js";
export type { AnthropicOptions } from "./ai/anthropic.js";
export { GeminiProvider } from "./ai/gemini.js";
export type { GeminiOptions } from "./ai/gemini.js";
export { HostedService, LocalService, hosted, local } from "./ai/presets.js";
export { tpick } from "./runtime/pick.js";
export * from "./locales.js";
export type * from "./types.js";
