import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { browse, listLanguages } from "../../src/cli/browse.js";

const browser = vi.hoisted(() => ({ run: vi.fn((): Promise<void> => Promise.resolve()) }));
vi.mock("../../src/cli/browse-terminal.js", () => ({ runBrowser: browser.run }));

/** A stream that reports itself as a terminal, or not, the way `process.stdin` and `process.stdout` do. */
const stream = (isTTY: boolean) => Object.assign(new PassThrough(), { isTTY });

describe("listLanguages", () => {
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
  });

  afterEach(async () => {
    vi.clearAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it("lists every language sorted by locale, skipping legacy sidecars", async () => {
    const { localesDir: dir, languages } = await listLanguages({ root });
    expect(dir).toBe(localesDir);
    expect(languages.map((language) => language.locale)).toEqual(["de", "en"]);
    expect(languages[0].file.messages).toEqual({ a: "Hallo" });
  });

  it("returns no languages when the catalogue directory does not exist", async () => {
    await rm(localesDir, { recursive: true, force: true });
    const { languages } = await listLanguages({ root });
    expect(languages).toEqual([]);
  });

  it("passes invalid locale file contents to onWarning", async () => {
    await writeFile(path.join(localesDir, "de.json"), JSON.stringify({ messages: { a: 1 }, sources: {} }));
    const onWarning = vi.fn();
    const { languages } = await listLanguages({ root, onWarning });
    expect(onWarning).toHaveBeenCalled();
    expect(languages.map((language) => language.locale)).toEqual(["de", "en"]);
  });
});

describe("browse", () => {
  let root: string;
  let localesDir: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "autoi18n-browse-"));
    localesDir = path.join(root, ".vite-plugin-ai-auto-i18n", "locales");
    await mkdir(localesDir, { recursive: true });
    await writeFile(
      path.join(localesDir, "en.json"),
      JSON.stringify({ messages: { a: "Hello" }, sources: { a: "Hello" } }),
    );
    await writeFile(
      path.join(localesDir, "de.json"),
      JSON.stringify({ messages: { a: "Hallo" }, sources: { a: "Hello" } }),
    );
  });

  afterEach(async () => {
    vi.clearAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it("does not open the browser when there are no locale files", async () => {
    await rm(localesDir, { recursive: true, force: true });
    const result = await browse({ root, input: stream(true), output: stream(true) });
    expect(result).toEqual({ localesDir, opened: false });
    expect(browser.run).not.toHaveBeenCalled();
  });

  it.each([
    ["the input", false, true],
    ["the output", true, false],
  ])("refuses to open without a terminal for %s", async (_name, inputTTY, outputTTY) => {
    await expect(browse({ root, input: stream(inputTTY), output: stream(outputTTY) })).rejects.toThrow(
      "browse needs an interactive terminal",
    );
    expect(browser.run).not.toHaveBeenCalled();
  });

  it("opens the browser with the languages, the source locale and the terminal streams", async () => {
    const input = stream(true);
    const output = stream(true);

    const result = await browse({ root, sourceLocale: "de", input, output });

    expect(result).toEqual({ localesDir, opened: true });
    expect(browser.run).toHaveBeenCalledWith(
      [expect.objectContaining({ locale: "de" }), expect.objectContaining({ locale: "en" })],
      "de",
      expect.objectContaining({ input, output }),
    );
  });
});
