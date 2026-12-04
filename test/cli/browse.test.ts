import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browser = vi.hoisted(() => ({ run: vi.fn((): Promise<void> => Promise.resolve()) }));
vi.mock("../../src/cli/browse-terminal.js", () => ({ runBrowser: browser.run }));

/** Runs the browse CLI (which calls main() on import) with the given arguments inside `cwd`. */
async function runCli(cwd: string, args: string[]): Promise<void> {
  const originalArgv = process.argv;
  const originalCwd = process.cwd();
  process.argv = ["node", "browse.js", ...args];
  process.chdir(cwd);
  vi.resetModules();
  try {
    await import("../../src/cli/browse.js");
    await vi.waitFor(() =>
      expect(
        process.exitCode === 1 ||
          vi.mocked(console.log).mock.calls.length + vi.mocked(console.error).mock.calls.length > 0 ||
          browser.run.mock.calls.length > 0,
      ).toBe(true),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    process.argv = originalArgv;
    process.chdir(originalCwd);
  }
}

const textOf = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((call) => String(call[0])).join("\n");

/** Sets whether stdin and stdout count as a terminal for the duration of a test. */
function setTTY(value: boolean): void {
  for (const stream of [process.stdin, process.stdout]) {
    Object.defineProperty(stream, "isTTY", { value, configurable: true });
  }
}

describe("browse CLI", () => {
  let root: string;
  let localesDir: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "autoi18n-browse-"));
    localesDir = path.join(root, ".vite-plugin-ai-auto-i18n", "locales");
    await mkdir(localesDir, { recursive: true });
    await writeFile(
      path.join(localesDir, "en.json"),
      JSON.stringify({ messages: { a: "Hello", b: "Bye" }, sources: { a: "Hello", b: "Bye" } }),
    );
    await writeFile(
      path.join(localesDir, "de.json"),
      JSON.stringify({ messages: { a: "Hallo" }, sources: { a: "Hello" } }),
    );
    await writeFile(path.join(localesDir, "de.sources.json"), JSON.stringify({ messages: {}, sources: {} }));
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    browser.run.mockClear();
    setTTY(false);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    setTTY(false);
    await rm(root, { recursive: true, force: true });
  });

  it("lists every language with its progress, skipping legacy sidecars", async () => {
    await runCli(root, ["--list"]);
    expect(textOf(vi.mocked(console.log))).toBe("de  1/2 translated\nen  2/2 translated (source)");
    expect(browser.run).not.toHaveBeenCalled();
  });

  it("marks the language passed as --source-locale", async () => {
    await runCli(root, ["--list", "--source-locale", "de"]);
    expect(textOf(vi.mocked(console.log))).toBe("de  2/2 translated (source)\nen  2/2 translated");
  });

  it("reports a directory with no locale files and does not open the browser", async () => {
    await rm(localesDir, { recursive: true, force: true });
    setTTY(true);
    await runCli(root, []);
    expect(textOf(vi.mocked(console.log))).toContain("nothing to browse");
    expect(browser.run).not.toHaveBeenCalled();
  });

  it("refuses to open the interactive view without a terminal", async () => {
    await runCli(root, []);
    expect(process.exitCode).toBe(1);
    expect(textOf(vi.mocked(console.error))).toContain("interactive terminal");
    expect(browser.run).not.toHaveBeenCalled();
  });

  it("opens the browser on the terminal with the languages and source locale", async () => {
    setTTY(true);
    await runCli(root, ["--source-locale", "de"]);
    expect(browser.run).toHaveBeenCalledWith(
      [expect.objectContaining({ locale: "de" }), expect.objectContaining({ locale: "en" })],
      "de",
      expect.objectContaining({ input: process.stdin, output: process.stdout }),
    );
  });

  it("warns about values it drops and still lists the file", async () => {
    await writeFile(path.join(localesDir, "de.json"), JSON.stringify({ messages: { a: 1 }, sources: {} }));
    await runCli(root, ["--list"]);
    expect(vi.mocked(console.warn)).toHaveBeenCalled();
    expect(textOf(vi.mocked(console.log))).toContain("de  0/2 translated");
  });

  it("rejects unknown options", async () => {
    await runCli(root, ["--bogus"]);
    expect(process.exitCode).toBe(1);
    expect(vi.mocked(console.error)).toHaveBeenCalled();
  });
});
