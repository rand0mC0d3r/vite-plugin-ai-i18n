import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runCli } from "../../src/cli/run.js";
import type { Registry, RegistryEntry } from "../../src/types.js";

const browser = vi.hoisted(() => ({ run: vi.fn((): Promise<void> => Promise.resolve()) }));
vi.mock("../../src/cli/browse-terminal.js", () => ({ runBrowser: browser.run }));

const OLD = "2020-01-01T00:00:00.000Z";

function entry(id: string, status: RegistryEntry["status"], lastSeen: string): RegistryEntry {
  return {
    id,
    source: `text ${id}`,
    component: "App",
    location: "src/a.tsx:1",
    status,
    firstSeen: OLD,
    lastSeen,
    fingerprint: id,
  };
}

/** Sets whether stdin and stdout count as a terminal, returning a function that restores them. */
function setTTY(value: boolean): () => void {
  const streams = [process.stdin, process.stdout];
  const before = streams.map((stream) => Object.getOwnPropertyDescriptor(stream, "isTTY"));
  for (const stream of streams) Object.defineProperty(stream, "isTTY", { value, configurable: true });
  return () =>
    streams.forEach((stream, index) => {
      const descriptor = before[index];
      if (descriptor) Object.defineProperty(stream, "isTTY", descriptor);
      else Reflect.deleteProperty(stream, "isTTY");
    });
}

const printed = (spy: { mock: { calls: string[][] } }) => spy.mock.calls.map((call) => String(call[0])).join("\n");

describe("runCli", () => {
  let root: string;
  let outDir: string;
  let restoreTTY: () => void;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "autoi18n-cli-"));
    outDir = path.join(root, ".vite-plugin-ai-auto-i18n");
    await mkdir(path.join(outDir, "locales"), { recursive: true });
    await writeFile(
      path.join(root, "vite-i18n.config.js"),
      `export default { locales: ["en", "de"], sourceLocale: "en" };\n`,
    );
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    browser.run.mockClear();
    restoreTTY = setTTY(false);
  });

  afterEach(async () => {
    restoreTTY();
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  describe("help and unknown commands", () => {
    it.each([[["help"]], [["--help"]], [["-h"]], [["prune", "--help"]], [["browse", "-h"]]])(
      "prints usage and exits 0 for %j",
      async (argv) => {
        expect(await runCli(argv)).toBe(0);
        expect(printed(vi.mocked(console.log))).toContain("Usage: vite-i18n [command] [options]");
      },
    );

    it("prints an error and usage and exits 1 for an unknown command", async () => {
      expect(await runCli(["bogus"])).toBe(1);
      expect(vi.mocked(console.error)).toHaveBeenCalledWith('vite-plugin-ai-auto-i18n: unknown command "bogus"');
      expect(printed(vi.mocked(console.error))).toContain("Usage: vite-i18n");
    });
  });

  describe("prune", () => {
    it("reports that there is nothing to prune when no registry exists", async () => {
      expect(await runCli(["prune", "--root", root])).toBe(0);
      expect(printed(vi.mocked(console.log))).toMatch(/no registry found .*nothing to prune/);
    });

    it("prints what it removed", async () => {
      const registry: Registry = {
        version: 1,
        entries: { keep: entry("keep", "active", OLD), gone: entry("gone", "orphaned", OLD) },
      };
      await writeFile(path.join(outDir, "registry.json"), JSON.stringify(registry));
      await writeFile(
        path.join(outDir, "locales", "de.json"),
        JSON.stringify({ messages: { keep: "A", gone: "C" }, sources: {} }),
      );

      expect(await runCli(["prune", "--root", root])).toBe(0);

      const output = printed(vi.mocked(console.log));
      expect(output).toContain(
        "vite-plugin-ai-auto-i18n: removed 1 registry entries orphaned for more than 43200 minutes.",
      );
      expect(output).toContain("vite-plugin-ai-auto-i18n: removed stale keys from 1 locale files.");
      expect(output).not.toContain("locale files for locales not in");
    });

    it("logs every removal in debug mode", async () => {
      await writeFile(
        path.join(root, "vite-i18n.config.js"),
        `export default { locales: ["de"], sourceLocale: "en" };\n`,
      );
      await writeFile(
        path.join(outDir, "registry.json"),
        JSON.stringify({ version: 1, entries: { gone: entry("gone", "orphaned", OLD) } }),
      );
      await writeFile(
        path.join(outDir, "locales", "de.json"),
        JSON.stringify({ messages: { gone: "C" }, sources: {} }),
      );
      await writeFile(path.join(outDir, "locales", "ro.json"), JSON.stringify({ messages: {}, sources: {} }));

      expect(await runCli(["prune", "--root", root, "--debug"])).toBe(0);

      const lines = vi
        .mocked(console.log)
        .mock.calls.map((call) => String(call[0]))
        .filter((line) => line.startsWith("[vite-plugin-ai-auto-i18n debug]"));
      expect(lines).toEqual([
        expect.stringMatching(/removed gone "text gone" \(last seen 2020/),
        expect.stringMatching(/removed .*ro\.json; its locale is not in vite-i18n\.config\.js$/),
        expect.stringMatching(/removed gone from .*de\.json$/),
      ]);
      expect(printed(vi.mocked(console.log))).toContain(
        "vite-plugin-ai-auto-i18n: removed 1 locale files for locales not in vite-i18n.config.js.",
      );
    });

    it("rejects a retention that is not a number of minutes", async () => {
      expect(await runCli(["prune", "--root", root, "--retention-minutes", "soon"])).toBe(1);
      expect(vi.mocked(console.error)).toHaveBeenCalledWith(
        "vite-plugin-ai-auto-i18n: --retention-minutes must be a number of minutes, 0 or more",
      );
    });

    it("reports a missing configuration and exits 1", async () => {
      await rm(path.join(root, "vite-i18n.config.js"));
      await writeFile(path.join(outDir, "registry.json"), JSON.stringify({ version: 1, entries: {} }));

      expect(await runCli(["prune", "--root", root])).toBe(1);
      expect(vi.mocked(console.error)).toHaveBeenCalledWith(
        expect.stringContaining("vite-i18n.config.js was not found"),
      );
    });
  });

  describe("stats", () => {
    it("prints the text report", async () => {
      await writeFile(
        path.join(outDir, "registry.json"),
        JSON.stringify({ version: 1, entries: { a: entry("a", "active", OLD) } }),
      );

      expect(await runCli(["stats", "--root", root])).toBe(0);
      expect(printed(vi.mocked(console.log))).toContain("entries: 1 (1 active, 0 orphaned)");
    });

    it("prints the report as JSON with --json", async () => {
      await writeFile(
        path.join(outDir, "registry.json"),
        JSON.stringify({ version: 1, entries: { a: entry("a", "active", OLD) } }),
      );
      await writeFile(path.join(outDir, "locales", "de.json"), JSON.stringify({ messages: {}, sources: {} }));

      expect(await runCli(["stats", "--root", root, "--json"])).toBe(0);
      const report = JSON.parse(printed(vi.mocked(console.log))) as { registry: { total: number } };
      expect(report.registry.total).toBe(1);
    });

    it("reports that there is nothing to report when no registry exists", async () => {
      expect(await runCli(["stats", "--root", root])).toBe(0);
      expect(printed(vi.mocked(console.log))).toMatch(/no registry found .*nothing to report/);
    });

    it("prints missing, outdated and orphaned keys with --verbose", async () => {
      await writeFile(
        path.join(outDir, "registry.json"),
        JSON.stringify({ version: 1, entries: { a: entry("a", "active", OLD), b: entry("b", "active", OLD) } }),
      );
      await writeFile(
        path.join(outDir, "locales", "fr.json"),
        JSON.stringify({ messages: { a: "Bonjour", gone: "x" }, sources: { a: "changed", gone: "x" } }),
      );

      expect(await runCli(["stats", "--root", root, "--verbose"])).toBe(0);
      const output = printed(vi.mocked(console.log));
      expect(output).toContain("fr missing: b");
      expect(output).toContain("fr outdated: a");
      expect(output).toContain("fr orphaned keys: gone");
    });

    it("rejects an unknown option", async () => {
      expect(await runCli(["stats", "--bogus"])).toBe(1);
      expect(vi.mocked(console.error)).toHaveBeenCalledWith(expect.stringContaining("Unknown option '--bogus'"));
    });

    it("rejects an option that is missing its value", async () => {
      expect(await runCli(["stats", "--directory"])).toBe(1);
      expect(vi.mocked(console.error)).toHaveBeenCalledWith(
        expect.stringContaining("Option '--directory <value>' argument missing"),
      );
    });

    it("rejects a flag given where a value is expected", async () => {
      expect(await runCli(["stats", "--directory", "--json"])).toBe(1);
      expect(vi.mocked(console.error)).toHaveBeenCalledWith(
        expect.stringContaining("Option '--directory' argument is ambiguous"),
      );
    });
  });

  describe("browse", () => {
    it("runs browse when no command is given, or when only options are", async () => {
      await writeFile(path.join(outDir, "locales", "de.json"), JSON.stringify({ messages: {}, sources: {} }));
      vi.spyOn(process, "cwd").mockReturnValue(root);
      restoreTTY();
      restoreTTY = setTTY(true);

      expect(await runCli([])).toBe(0);
      expect(await runCli(["--source-locale", "de"])).toBe(0);
      expect(browser.run).toHaveBeenCalledTimes(2);
      expect(browser.run).toHaveBeenLastCalledWith(
        [expect.objectContaining({ locale: "de" })],
        "de",
        expect.anything(),
      );
    });

    it("rejects an unknown option given without a command", async () => {
      expect(await runCli(["--bogus", "--root", root])).toBe(1);
      expect(printed(vi.mocked(console.error))).toContain("--bogus");
      expect(browser.run).not.toHaveBeenCalled();
    });

    it("lists the languages with --list without a terminal", async () => {
      await writeFile(path.join(outDir, "locales", "de.json"), JSON.stringify({ messages: {}, sources: {} }));
      await writeFile(
        path.join(outDir, "locales", "en.json"),
        JSON.stringify({ messages: { a: "Hello" }, sources: { a: "Hello" } }),
      );

      expect(await runCli(["browse", "--root", root, "--list"])).toBe(0);
      expect(printed(vi.mocked(console.log))).toMatch(/de\s+0\/1 translated\n.*en\s+1\/1 translated \(source\)/);
      expect(browser.run).not.toHaveBeenCalled();
    });

    it("says there is nothing to list when the catalogue directory is empty", async () => {
      expect(await runCli(["browse", "--root", root, "--list"])).toBe(0);
      expect(printed(vi.mocked(console.log))).toContain("nothing to browse");
    });

    it("refuses to open the interactive view without a terminal", async () => {
      await writeFile(path.join(outDir, "locales", "de.json"), JSON.stringify({ messages: {}, sources: {} }));

      expect(await runCli(["browse", "--root", root])).toBe(1);
      expect(printed(vi.mocked(console.error))).toContain("interactive terminal");
      expect(browser.run).not.toHaveBeenCalled();
    });

    it("opens the browser when a terminal is attached", async () => {
      await writeFile(path.join(outDir, "locales", "de.json"), JSON.stringify({ messages: {}, sources: {} }));
      restoreTTY();
      restoreTTY = setTTY(true);

      expect(await runCli(["browse", "--root", root, "--source-locale", "de"])).toBe(0);
      expect(browser.run).toHaveBeenCalledWith([expect.objectContaining({ locale: "de" })], "de", expect.anything());
    });

    it("reports an empty catalogue instead of opening the browser", async () => {
      restoreTTY();
      restoreTTY = setTTY(true);

      expect(await runCli(["browse", "--root", root])).toBe(0);
      expect(printed(vi.mocked(console.log))).toContain("nothing to browse");
      expect(browser.run).not.toHaveBeenCalled();
    });
  });
});
