import path from "node:path";

import type { ConfigEnv, Plugin, ResolvedConfig, ViteDevServer } from "vite";

import { MODULE_SCOPE } from "./compiler/extract.js";
import { RUNTIME_MODULE, transformSource } from "./compiler/transform.js";
import type { OptionsLoader } from "./config-file.js";
import { hashContent } from "./io/files.js";
import { pluginError, pluginMessage } from "./messages.js";
import { CONFIG_FILE_NAME, configFilePath, validateOptions } from "./options.js";
import { reporterFor, Syncer } from "./sync.js";
import { createRuntimeModule } from "./virtual/runtime.js";

/** HMR event name that carries updated catalogues to the browser in dev. */
const UPDATE_EVENT = "vite-plugin-ai-auto-i18n:update";
/** Delay before a burst of file add/remove events triggers one re-index. */
const WATCH_DEBOUNCE_MS = 150;
/** Id of the runtime module as Vite stores it after resolveId. */
const RUNTIME_MODULE_ID = `\0${RUNTIME_MODULE}`;

/**
 * Builds the Vite plugin. The options come from `loadOptions`, which `autoI18n()` points at `vite-i18n.config.js`.
 * Tests pass their own loader so they can use provider objects that a config file cannot hold.
 *
 * Options are loaded and validated in the `config` hook, so a bad configuration stops Vite before the build starts.
 */
export function createAutoI18nPlugin(loadOptions: OptionsLoader): Plugin {
  let syncer!: Syncer;
  let config!: ResolvedConfig;
  let configPath = "";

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
    for (const messages of syncer.state.fileMessages.values()) {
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
      data: {
        catalogs: Object.fromEntries(locales.map((locale) => [locale, syncer.state.catalogs.get(locale)])),
      },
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
      config.logger.error(pluginMessage(`re-translation failed: ${(error as Error).message}`));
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
    config(userConfig: { root?: string }, env: ConfigEnv): Promise<void> | void {
      const root = path.resolve(userConfig.root ?? process.cwd());
      const apply = (options: unknown): void => {
        validateOptions(options);
        syncer = new Syncer(options);
        configPath = configFilePath(root);
      };
      // The file loader returns a promise. A loader that returns the options directly is applied straight away.
      const loaded = loadOptions(root, env);
      if (loaded instanceof Promise) return loaded.then(apply);
      apply(loaded);
      return undefined;
    },
    configResolved(resolved) {
      config = resolved;
      syncer.attach(resolved);
      const selected = syncer.selectedLocale();
      if (selected !== syncer.sourceLocale && !syncer.locales.includes(selected)) {
        throw pluginError(
          `locale "${selected}" is not one of the configured locales (${syncer.locales.join(", ")}). Add it to locales in ${CONFIG_FILE_NAME}, or choose one of those locales for the locale option or the AUTOI18N_LOCALE variable.`,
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
      return createRuntimeModule(syncer.state.catalogFiles, syncer.sourceLocale, servedReloadOnSwitch);
    },
    configureServer(devServer) {
      server = devServer;
      // Adding or removing a file cannot go through handleHotUpdate, so re-index here.
      devServer.watcher.on("add", (file) => {
        if (syncer.isSourceCandidate(file)) scheduleRetranslate();
      });
      devServer.watcher.on("unlink", (file) => {
        if (syncer.state.fileMessages.has(file)) scheduleRetranslate();
      });
      // Options are read when the server starts, so saving the options file restarts the server to pick them up.
      devServer.watcher.on("change", (file) => {
        if (path.resolve(file) !== configPath) return;
        devServer.restart().catch((error: unknown) => {
          const reason = error instanceof Error ? error.message : String(error);
          config.logger.error(pluginMessage(`could not restart after ${CONFIG_FILE_NAME} changed: ${reason}`));
        });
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
      if (!syncer.state.fileMessages.has(file)) return null;
      // Hashed once: the same hash decides whether the index is stale and whether the messages still fit this code.
      const codeHash = hashContent(code);
      if (codeHash !== syncer.state.hashOf(file)) {
        // The file changed after it was indexed, e.g. the watcher has not fired yet; re-index once.
        await syncer.runSync(reporterFor(config.logger), file);
      }
      const messages = syncer.state.fileMessages.get(file);
      if (!messages || codeHash !== syncer.state.hashOf(file)) {
        if (!syncer.state.warnedFiles.has(file)) {
          syncer.state.warnedFiles.add(file);
          this.warn(pluginMessage(`${file} changed while it was being indexed; its messages are left untranslated.`));
        }
        return null;
      }
      // A module with no messages comes out unchanged, so there is nothing to transform.
      if (messages.length === 0) return null;
      const locale = syncer.isServing() ? syncer.sourceLocale : syncer.selectedLocale();
      // The dev server always uses source maps; a build only needs them when Vite writes sourcemaps.
      const withMap = syncer.isServing() || Boolean(config.build.sourcemap);
      const result = transformSource(
        code,
        file,
        messages,
        locale,
        syncer.state.catalogs.get(locale) ?? {},
        syncer.delivery === "runtime",
        syncer.sourceLocale,
        withMap,
      );
      return { code: result.code, map: result.map };
    },
    async handleHotUpdate({ file }) {
      // Catalogue writes must not trigger a reload; the new data is pushed over the custom event instead.
      if (file.startsWith(syncer.localesDir() + path.sep)) return [];
      if (!syncer.state.fileMessages.has(file)) return undefined;
      await retranslate(file);
      return undefined;
    },
  };
}
