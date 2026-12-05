import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RUNTIME_MODULE } from "../src/compiler/transform.js";
import { type AutoI18nOptions, PartialTranslationError } from "../src/index.js";
import { createAutoI18nPlugin } from "../src/plugin.js";
import type { TranslationProvider, TranslationRequest } from "../src/types.js";

// Stands in for vite-i18n.config.js: the options are handed straight to the plugin's config hook.
const autoI18n = (options: unknown) => createAutoI18nPlugin(() => options);

const IMPORT = `import { t } from "virtual:vite-plugin-ai-auto-i18n";\n`;
const SOURCE = `${IMPORT}export function App() { return <button title={t("Save the file")}>{t("Save")}</button>; }\n`;
const TWO_SAVES = `${IMPORT}export function App() { return <div><button>{t("Save")}</button><button>{t("Save")}</button></div>; }\n`;
const ONE_SAVE = `${IMPORT}export function App() { return <div><button>{t("Save")}</button></div>; }\n`;

interface Ctx {
  info: ReturnType<typeof vi.fn>;
  warn: ReturnType<typeof vi.fn>;
  error: ReturnType<typeof vi.fn>;
}

interface FakeServer {
  watcher: { on: (event: string, handler: (file: string) => void) => void };
  ws: { send: ReturnType<typeof vi.fn> };
  moduleGraph: { getModuleById: ReturnType<typeof vi.fn>; invalidateModule: ReturnType<typeof vi.fn> };
  handlers: Record<string, (file: string) => void>;
}

interface Hooks {
  config(userConfig: { root: string }, env: { command: string; mode: string }): void;
  configResolved(config: Record<string, unknown>): void;
  buildStart(this: Ctx): Promise<void>;
  transform(this: Ctx, code: string, id: string): Promise<{ code: string; map: unknown } | null>;
  resolveId(id: string): string | undefined;
  load(id: string): string | undefined;
  configureServer(server: FakeServer): void;
  handleHotUpdate(ctx: { file: string }): Promise<unknown>;
  closeBundle(): void;
}

const context = (): Ctx => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn((message: string) => {
    throw new Error(message);
  }),
});

const fakeProvider = (): TranslationProvider & { calls: TranslationRequest[][] } => {
  const calls: TranslationRequest[][] = [];
  return {
    calls,
    translate({ messages }) {
      calls.push(messages);
      return Promise.resolve(Object.fromEntries(messages.map((m) => [m.id, `DE:${m.source}`])));
    },
  };
};

// Shape of the generated locale file under .vite-plugin-ai-auto-i18n/locales.
type LocaleFile = { messages: Record<string, string>; sources: Record<string, string> };

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, "utf8")) as T;
}

describe("autoI18n plugin", () => {
  let root: string;
  let logger: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
  const savedLocaleEnv = process.env["AUTOI18N_LOCALE"];

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "autoi18n-plugin-"));
    await mkdir(path.join(root, "src"), { recursive: true });
    logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    delete process.env["AUTOI18N_LOCALE"];
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (savedLocaleEnv === undefined) delete process.env["AUTOI18N_LOCALE"];
    else process.env["AUTOI18N_LOCALE"] = savedLocaleEnv;
    await rm(root, { recursive: true, force: true });
  });

  const srcFile = (name = "App.tsx") => path.join(root, "src", name);
  const localeFile = (locale: string) => path.join(root, ".vite-plugin-ai-auto-i18n/locales", `${locale}.json`);

  function start(options: AutoI18nOptions, command: "build" | "serve" = "build", sourcemap = false): Hooks {
    const plugin = autoI18n(options) as unknown as Hooks;
    plugin.config({ root }, { command, mode: "test" });
    plugin.configResolved({ root, command, logger, build: { sourcemap } });
    return plugin;
  }

  it("bakes the translated text into the source on transform in build mode", async () => {
    await writeFile(srcFile(), SOURCE);
    const hooks = start({ locales: ["en", "de"], provider: fakeProvider(), locale: "de" });
    const ctx = context();
    await hooks.buildStart.call(ctx);
    const result = await hooks.transform.call(ctx, SOURCE, srcFile());
    expect(result?.code).toContain('"DE:Save the file"');
    expect(result?.code).toContain('"DE:Save"');
    expect(result?.code).not.toContain("__autoI18nT(");
  });

  it("skips the source map in build mode when sourcemaps are off", async () => {
    await writeFile(srcFile(), SOURCE);
    const hooks = start({ locales: ["en", "de"], provider: fakeProvider(), locale: "de" });
    const ctx = context();
    await hooks.buildStart.call(ctx);
    const result = await hooks.transform.call(ctx, SOURCE, srcFile());
    expect(result?.code).toContain('"DE:Save"');
    expect(result?.map).toBeNull();
  });

  it("keeps the source map in build mode when sourcemaps are on", async () => {
    await writeFile(srcFile(), SOURCE);
    const hooks = start({ locales: ["en", "de"], provider: fakeProvider(), locale: "de" }, "build", true);
    const ctx = context();
    await hooks.buildStart.call(ctx);
    const result = await hooks.transform.call(ctx, SOURCE, srcFile());
    expect(result?.map).not.toBeNull();
  });

  it("keeps the source map in serve mode even when sourcemaps are off", async () => {
    await writeFile(srcFile(), SOURCE);
    const hooks = start({ locales: ["en", "de"], provider: fakeProvider() }, "serve", false);
    const ctx = context();
    await hooks.buildStart.call(ctx);
    const result = await hooks.transform.call(ctx, SOURCE, srcFile());
    expect(result?.map).not.toBeNull();
  });

  it("returns null from transform for an indexed file with no messages", async () => {
    await writeFile(srcFile(), SOURCE);
    const plain = path.join(root, "src", "plain.tsx");
    await writeFile(plain, "export const answer = 42;\n");
    const hooks = start({ locales: ["en", "de"], provider: fakeProvider() });
    const ctx = context();
    await hooks.buildStart.call(ctx);
    expect(await hooks.transform.call(ctx, "export const answer = 42;\n", plain)).toBeNull();
  });

  it("uses the source text in serve mode, even when another locale is selected", async () => {
    await writeFile(srcFile(), SOURCE);
    const hooks = start({ locales: ["en", "de"], provider: fakeProvider(), locale: "de" }, "serve");
    const ctx = context();
    await hooks.buildStart.call(ctx);
    const result = await hooks.transform.call(ctx, SOURCE, srcFile());
    expect(result?.code).toContain('"Save the file"');
    expect(result?.code).not.toContain("DE:");
  });

  it("emits runtime lookups that import the virtual module in runtime delivery", async () => {
    await writeFile(srcFile(), SOURCE);
    const hooks = start({ locales: ["en", "de"], provider: fakeProvider(), delivery: "runtime" });
    const ctx = context();
    await hooks.buildStart.call(ctx);
    const result = await hooks.transform.call(ctx, SOURCE, srcFile());
    expect(result?.code).toContain(`from "${RUNTIME_MODULE}"`);
    expect(result?.code).toContain('__autoI18nT("');
  });

  it("persists the locale and reloads on switch only when module-scope messages exist in runtime delivery", async () => {
    await writeFile(srcFile(), `${IMPORT}const title = t("Save");\nexport const App = () => title;\n`);
    const hooks = start({ locales: ["en", "de"], provider: fakeProvider(), delivery: "runtime" });
    await hooks.buildStart.call(context());
    expect(hooks.load(`\0${RUNTIME_MODULE}`)).toContain("location.reload()");

    await writeFile(srcFile(), SOURCE);
    const componentOnly = start({ locales: ["en", "de"], provider: fakeProvider(), delivery: "runtime" });
    await componentOnly.buildStart.call(context());
    expect(componentOnly.load(`\0${RUNTIME_MODULE}`)).not.toContain("location.reload()");
  });

  it("returns null from transform for files that are not indexed", async () => {
    await writeFile(srcFile(), SOURCE);
    const hooks = start({ locales: ["en", "de"], provider: fakeProvider() });
    const ctx = context();
    await hooks.buildStart.call(ctx);
    expect(await hooks.transform.call(ctx, "const a = 1;", path.join(root, "src", "other.css"))).toBeNull();
  });

  it("strips query strings from the module id when looking up indexed files", async () => {
    await writeFile(srcFile(), SOURCE);
    const hooks = start({ locales: ["en", "de"], provider: fakeProvider(), locale: "de" });
    const ctx = context();
    await hooks.buildStart.call(ctx);
    const result = await hooks.transform.call(ctx, SOURCE, `${srcFile()}?v=1`);
    expect(result?.code).toContain('"DE:Save"');
  });

  it("re-indexes a file that changed after the last build before transforming it", async () => {
    await writeFile(srcFile(), SOURCE);
    const hooks = start({ locales: ["en", "de"], provider: fakeProvider(), locale: "de" });
    const ctx = context();
    await hooks.buildStart.call(ctx);

    const changed = SOURCE.replace("Save the file", "Save the document");
    await writeFile(srcFile(), changed);
    const result = await hooks.transform.call(ctx, changed, srcFile());
    expect(result?.code).toContain('"DE:Save the document"');
    expect(ctx.warn).not.toHaveBeenCalled();
  });

  it("leaves a file untranslated and warns once when its code differs from the disk", async () => {
    await writeFile(srcFile(), SOURCE);
    const hooks = start({ locales: ["en", "de"], provider: fakeProvider() });
    const ctx = context();
    await hooks.buildStart.call(ctx);

    const unsaved = SOURCE.replace("Save the file", "Unsaved text");
    expect(await hooks.transform.call(ctx, unsaved, srcFile())).toBeNull();
    expect(await hooks.transform.call(ctx, unsaved, srcFile())).toBeNull();
    expect(ctx.warn).toHaveBeenCalledTimes(1);
    expect(ctx.warn.mock.calls[0][0]).toMatch(/changed while it was being indexed/);
  });

  it("resolves and loads the virtual runtime module listing every catalogue", async () => {
    await writeFile(srcFile(), SOURCE);
    const hooks = start({ locales: ["en", "de"], provider: fakeProvider() });
    await hooks.buildStart.call(context());
    expect(hooks.resolveId(RUNTIME_MODULE)).toBe(`\0${RUNTIME_MODULE}`);
    expect(hooks.resolveId("./other")).toBeUndefined();
    expect(hooks.load(`\0${RUNTIME_MODULE}`)).toContain(`"de": () => import(`);
    expect(hooks.load("./other")).toBeUndefined();
  });

  it("only translates the explicitly selected locale when building one locale", async () => {
    await writeFile(srcFile(), SOURCE);
    const provider = fakeProvider();
    const hooks = start({ locales: ["en", "de", "fr"], provider, locale: "fr" });
    await hooks.buildStart.call(context());
    expect(existsSync(localeFile("fr"))).toBe(true);
    expect(existsSync(localeFile("de"))).toBe(false);
    expect(provider.calls.length).toBe(1);
  });

  it("honours the AUTOI18N_LOCALE environment variable as the selected locale", async () => {
    await writeFile(srcFile(), SOURCE);
    process.env["AUTOI18N_LOCALE"] = "de";
    const hooks = start({ locales: ["en", "de", "fr"], provider: fakeProvider() });
    await hooks.buildStart.call(context());
    expect(existsSync(localeFile("de"))).toBe(true);
    expect(existsSync(localeFile("fr"))).toBe(false);
  });

  it("rejects a selected locale that is not in the configured list", () => {
    process.env["AUTOI18N_LOCALE"] = "xx";
    const plugin = autoI18n({ locales: ["en", "de"] }) as unknown as Hooks;
    plugin.config({ root }, { command: "build", mode: "test" });
    expect(() => plugin.configResolved({ root, command: "build", logger })).toThrow(
      /"xx" is not one of the configured locales/,
    );
  });

  it("fails the build when a locale needs translation but no provider is configured and failOnMissingProvider is set", async () => {
    await writeFile(srcFile(), SOURCE);
    const hooks = start({ locales: ["en", "de"], failOnMissingProvider: true });
    await expect(hooks.buildStart.call(context())).rejects.toThrow(/Missing 2 de translations/);
  });

  it("reports untranslated messages as information when no provider is configured", async () => {
    await writeFile(srcFile(), SOURCE);
    const hooks = start({ locales: ["en", "de"] });
    const ctx = context();
    await hooks.buildStart.call(ctx);
    expect(ctx.info).toHaveBeenCalledWith(expect.stringMatching(/2 de messages have no translation/));
    expect(ctx.warn).not.toHaveBeenCalled();
  });

  it("warns about untranslated messages when a provider is configured but returned nothing", async () => {
    await writeFile(srcFile(), SOURCE);
    const silent: TranslationProvider = { translate: () => Promise.resolve({}) };
    const hooks = start({ locales: ["en", "de"], provider: silent });
    const ctx = context();
    await hooks.buildStart.call(ctx);
    expect(ctx.warn).toHaveBeenCalledWith(expect.stringMatching(/2 de messages have no translation/));
  });

  it("throws the first locale failure and warns about the others, keeping the previous file", async () => {
    await writeFile(srcFile(), SOURCE);
    const failing: TranslationProvider = {
      translate: () => Promise.reject(new Error("boom")),
    };
    const hooks = start({ locales: ["en", "de", "fr"], provider: failing });
    const ctx = context();
    await expect(hooks.buildStart.call(ctx)).rejects.toThrow("boom");
    expect(ctx.warn).toHaveBeenCalledWith(expect.stringMatching(/fr translation failed: boom/));
    expect(existsSync(localeFile("de"))).toBe(false);
  });

  it("warns about failed batches but still writes the translations that succeeded", async () => {
    await writeFile(srcFile(), SOURCE);
    const partial: TranslationProvider = {
      translate: ({ messages }) =>
        Promise.reject(
          new PartialTranslationError("1 messages failed to translate: busy", { [messages[0].id]: "Speichern" }, 1),
        ),
    };
    const hooks = start({ locales: ["en", "de"], provider: partial });
    const ctx = context();
    await hooks.buildStart.call(ctx);
    expect(ctx.warn).toHaveBeenCalledWith(
      expect.stringMatching(/1 de translation batches failed \(1 messages failed to translate: busy\)/),
    );
    const file = await readJson<LocaleFile>(localeFile("de"));
    expect(Object.values(file.messages)).toContain("Speichern");
  });

  it("warns about a duplicated text whose occurrence count changed, and fails when onAmbiguous is error", async () => {
    await writeFile(srcFile(), TWO_SAVES);
    await start({ locales: ["en", "de"], provider: fakeProvider() }).buildStart.call(context());

    await writeFile(srcFile(), ONE_SAVE);
    const warned = context();
    await start({ locales: ["en", "de"], provider: fakeProvider() }).buildStart.call(warned);
    expect(warned.warn).toHaveBeenCalledWith(expect.stringMatching(/duplicated texts changed occurrence count/));

    await writeFile(srcFile(), TWO_SAVES);
    await start({ locales: ["en", "de"], provider: fakeProvider() }).buildStart.call(context());

    await writeFile(srcFile(), ONE_SAVE);
    const strict = context();
    await expect(
      start({ locales: ["en", "de"], provider: fakeProvider(), onAmbiguous: "error" }).buildStart.call(strict),
    ).rejects.toThrow(/duplicated texts changed occurrence count/);
  });

  it("removes orphans past their retention period and logs the removals in debug mode", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await writeFile(
      srcFile(),
      `${IMPORT}export function App() { return <div><p>{t("Keep")}</p><p>{t("Remove me")}</p></div>; }\n`,
    );
    await start({ locales: ["en", "de"], provider: fakeProvider(), orphanRetentionMinutes: 0 }).buildStart.call(
      context(),
    );

    await writeFile(srcFile(), `${IMPORT}export function App() { return <div><p>{t("Keep")}</p></div>; }\n`);
    const ctx = context();
    await start({
      locales: ["en", "de"],
      provider: fakeProvider(),
      orphanRetentionMinutes: 0,
      debug: true,
    }).buildStart.call(ctx);
    expect(ctx.info).toHaveBeenCalledWith(
      "vite-plugin-ai-auto-i18n: removed 1 registry entries no longer in the source.",
    );
    expect(
      log.mock.calls
        .map((call) => String(call[0]))
        .some((line) => line.includes("removed") && line.includes('"Remove me"')),
    ).toBe(true);
    const registry = await readJson<{ entries: Record<string, { source: string }> }>(
      path.join(root, ".vite-plugin-ai-auto-i18n/registry.json"),
    );
    expect(Object.values(registry.entries).map((e) => e.source)).toEqual(["Keep"]);
  });

  it("logs translation costs through the plugin when costs is enabled", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await writeFile(srcFile(), SOURCE);
    await start({ locales: ["en", "de"], provider: fakeProvider(), costs: true }).buildStart.call(context());

    expect(
      log.mock.calls
        .map((call) => String(call[0]))
        .some((line) => line.includes("costs]") && line.includes("provider reported no usage")),
    ).toBe(true);
  });

  it("does not log translation costs by default", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await writeFile(srcFile(), SOURCE);
    await start({ locales: ["en", "de"], provider: fakeProvider() }).buildStart.call(context());

    expect(log.mock.calls.map((call) => String(call[0])).some((line) => line.includes("costs]"))).toBe(false);
  });

  it("deletes the legacy <locale>.sources.json sidecar files", async () => {
    await writeFile(srcFile(), SOURCE);
    await mkdir(path.join(root, ".vite-plugin-ai-auto-i18n/locales"), { recursive: true });
    await writeFile(path.join(root, ".vite-plugin-ai-auto-i18n/locales/de.sources.json"), "{}");
    await start({ locales: ["en", "de"], provider: fakeProvider() }).buildStart.call(context());
    expect(existsSync(path.join(root, ".vite-plugin-ai-auto-i18n/locales/de.sources.json"))).toBe(false);
  });

  it("writes the source-locale catalogue alongside the translations", async () => {
    await writeFile(srcFile(), SOURCE);
    await start({ locales: ["en", "de"], provider: fakeProvider() }).buildStart.call(context());
    const source = await readJson<LocaleFile>(localeFile("en"));
    expect(Object.values(source.messages)).toEqual(["Save the file", "Save"]);
  });

  describe("dev server", () => {
    function server(): FakeServer {
      const handlers: Record<string, (file: string) => void> = {};
      return {
        handlers,
        watcher: {
          on: (event, handler) => {
            handlers[event] = handler;
          },
        },
        ws: { send: vi.fn() },
        moduleGraph: { getModuleById: vi.fn(() => ({ id: "runtime" })), invalidateModule: vi.fn() },
      };
    }

    it("restarts the dev server when vite-i18n.config.js changes, and ignores other files", () => {
      const hooks = start({ locales: ["en", "de"], provider: fakeProvider() }, "serve");
      const restart = vi.fn(() => Promise.resolve());
      const dev = { ...server(), restart };
      hooks.configureServer(dev);

      dev.handlers["change"](srcFile());
      expect(restart).not.toHaveBeenCalled();

      dev.handlers["change"](path.join(root, "vite-i18n.config.js"));
      expect(restart).toHaveBeenCalledTimes(1);
    });

    it("logs an error when the dev server cannot restart after the options file changes", async () => {
      const hooks = start({ locales: ["en", "de"], provider: fakeProvider() }, "serve");
      const restart = vi.fn(() => Promise.reject(new Error("port in use")));
      const dev = { ...server(), restart };
      hooks.configureServer(dev);

      dev.handlers["change"](path.join(root, "vite-i18n.config.js"));
      await vi.waitFor(() =>
        expect(logger.error).toHaveBeenCalledWith(
          expect.stringContaining("could not restart after vite-i18n.config.js"),
        ),
      );
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("port in use"));
    });

    it("pushes fresh catalogues after a source file is added", async () => {
      await writeFile(srcFile(), SOURCE);
      const hooks = start({ locales: ["en", "de"], provider: fakeProvider() }, "serve");
      await hooks.buildStart.call(context());
      const dev = server();
      hooks.configureServer(dev);

      await writeFile(srcFile("New.tsx"), `${IMPORT}export function New() { return <p>{t("Hello")}</p>; }\n`);
      dev.handlers["add"](srcFile("New.tsx"));
      await vi.waitFor(() =>
        expect(dev.ws.send).toHaveBeenCalledWith(
          expect.objectContaining({ type: "custom", event: "vite-plugin-ai-auto-i18n:update" }),
        ),
      );
    });

    it("ignores added files that are not source candidates", async () => {
      await writeFile(srcFile(), SOURCE);
      const hooks = start({ locales: ["en", "de"], provider: fakeProvider() }, "serve");
      await hooks.buildStart.call(context());
      const dev = server();
      hooks.configureServer(dev);
      dev.handlers["add"](path.join(root, "src", "styles.css"));
      dev.handlers["add"](path.join(root, "src", "App.test.tsx"));
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(dev.ws.send).not.toHaveBeenCalled();
    });

    it("re-indexes when an indexed source file is removed but not when an unknown file is", async () => {
      await writeFile(srcFile(), SOURCE);
      const hooks = start({ locales: ["en", "de"], provider: fakeProvider() }, "serve");
      await hooks.buildStart.call(context());
      const dev = server();
      hooks.configureServer(dev);

      dev.handlers["unlink"](path.join(root, "src", "unknown.tsx"));
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(dev.ws.send).not.toHaveBeenCalled();

      await rm(srcFile());
      dev.handlers["unlink"](srcFile());
      await vi.waitFor(() => expect(dev.ws.send).toHaveBeenCalledTimes(1));
    });

    it("cancels a pending re-index when the bundle closes", async () => {
      await writeFile(srcFile(), SOURCE);
      const hooks = start({ locales: ["en", "de"], provider: fakeProvider() }, "serve");
      await hooks.buildStart.call(context());
      const dev = server();
      hooks.configureServer(dev);
      dev.handlers["add"](path.join(root, "src", "New.tsx"));
      hooks.closeBundle();
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(dev.ws.send).not.toHaveBeenCalled();
    });

    it("ignores HMR updates to catalogue files and to unindexed files", async () => {
      await writeFile(srcFile(), SOURCE);
      const hooks = start({ locales: ["en", "de"], provider: fakeProvider() }, "serve");
      await hooks.buildStart.call(context());
      const dev = server();
      hooks.configureServer(dev);
      expect(
        await hooks.handleHotUpdate({ file: path.join(root, ".vite-plugin-ai-auto-i18n/locales/de.json") }),
      ).toEqual([]);
      expect(await hooks.handleHotUpdate({ file: path.join(root, "src", "other.tsx") })).toBeUndefined();
      expect(dev.ws.send).not.toHaveBeenCalled();
    });

    it("re-translates and pushes catalogues when an indexed source file is edited", async () => {
      await writeFile(srcFile(), SOURCE);
      const hooks = start({ locales: ["en", "de"], provider: fakeProvider() }, "serve");
      await hooks.buildStart.call(context());
      const dev = server();
      hooks.configureServer(dev);
      await writeFile(srcFile(), SOURCE.replace("Save the file", "Save the note"));
      await hooks.handleHotUpdate({ file: srcFile() });
      const payloads = dev.ws.send.mock.calls.map(
        (call) => call[0] as { data?: { catalogs?: Record<string, unknown> } },
      );
      expect(payloads.some((p) => typeof p.data?.catalogs?.["de"] === "object")).toBe(true);
    });

    it("logs an error instead of rejecting when a dev re-translation fails", async () => {
      await writeFile(srcFile(), SOURCE);
      let offline = false;
      const flaky: TranslationProvider = {
        translate: ({ messages }) => {
          if (offline) return Promise.reject(new Error("offline"));
          return Promise.resolve(Object.fromEntries(messages.map((m) => [m.id, `DE:${m.source}`])));
        },
      };
      const hooks = start({ locales: ["en", "de"], provider: flaky }, "serve");
      await hooks.buildStart.call(context());
      const dev = server();
      hooks.configureServer(dev);
      await writeFile(srcFile(), SOURCE.replace("Save the file", "Broken"));
      offline = true;
      await hooks.handleHotUpdate({ file: srcFile() });
      expect(logger.error).toHaveBeenCalledWith(expect.stringMatching(/re-translation failed: offline/));
      expect(dev.ws.send).not.toHaveBeenCalled();
    });

    it("drops the cached runtime module and reloads when a module-scope message appears while serving", async () => {
      await writeFile(srcFile(), SOURCE);
      const hooks = start({ locales: ["en", "de"], provider: fakeProvider(), delivery: "runtime" }, "serve");
      await hooks.buildStart.call(context());
      hooks.load(`\0${RUNTIME_MODULE}`);
      const dev = server();
      hooks.configureServer(dev);
      await writeFile(srcFile(), `${IMPORT}const title = t("Save");\nexport const App = () => title;\n`);
      await hooks.handleHotUpdate({ file: srcFile() });
      expect(dev.moduleGraph.invalidateModule).toHaveBeenCalledWith({ id: "runtime" });
      expect(dev.ws.send).toHaveBeenCalledWith({ type: "full-reload" });
    });

    it("reloads even when Vite has not cached the runtime module yet", async () => {
      await writeFile(srcFile(), SOURCE);
      const hooks = start({ locales: ["en", "de"], provider: fakeProvider(), delivery: "runtime" }, "serve");
      await hooks.buildStart.call(context());
      hooks.load(`\0${RUNTIME_MODULE}`);
      const dev = server();
      dev.moduleGraph.getModuleById.mockReturnValue(undefined);
      hooks.configureServer(dev);
      await writeFile(srcFile(), `${IMPORT}const title = t("Save");\nexport const App = () => title;\n`);
      await hooks.handleHotUpdate({ file: srcFile() });
      expect(dev.moduleGraph.invalidateModule).not.toHaveBeenCalled();
      expect(dev.ws.send).toHaveBeenCalledWith({ type: "full-reload" });
    });

    it("does not reload when the module-scope messages are unchanged", async () => {
      await writeFile(srcFile(), SOURCE);
      const hooks = start({ locales: ["en", "de"], provider: fakeProvider(), delivery: "runtime" }, "serve");
      await hooks.buildStart.call(context());
      hooks.load(`\0${RUNTIME_MODULE}`);
      const dev = server();
      hooks.configureServer(dev);
      await writeFile(srcFile(), SOURCE.replace("Save the file", "Save the note"));
      await hooks.handleHotUpdate({ file: srcFile() });
      expect(dev.moduleGraph.invalidateModule).not.toHaveBeenCalled();
      expect(dev.ws.send).not.toHaveBeenCalledWith({ type: "full-reload" });
    });
  });
});
