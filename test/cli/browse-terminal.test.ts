import { PassThrough } from "node:stream";

import { describe, expect, it, vi } from "vitest";

import { NO_COSTS } from "../../src/cli/browse-costs.js";
import { type Language, NO_INSPECTOR, type PruneNotice } from "../../src/cli/browse-model.js";
import { type BrowserData, runBrowser } from "../../src/cli/browse-terminal.js";

const ENTER = "\x1b[?1049h\x1b[?25l";
const LEAVE = "\x1b[?25h\x1b[?1049l";
const CLEAR = "\x1b[H\x1b[2J";

const languages: Language[] = [
  { locale: "en", file: { messages: { a: "Hello", b: "Bye" }, sources: {} } },
  { locale: "de", file: { messages: { a: "Hallo" }, sources: {} } },
];

function streams({ tty = false, columns, rows }: { tty?: boolean; columns?: number; rows?: number } = {}) {
  const input = Object.assign(new PassThrough(), { isTTY: tty, setRawMode: vi.fn() });
  const output = new PassThrough() as PassThrough & { columns?: number; rows?: number };
  if (columns !== undefined) output.columns = columns;
  if (rows !== undefined) output.rows = rows;
  let written = "";
  output.on("data", (chunk: Buffer | string) => {
    written += String(chunk);
  });
  return { input, output, written: () => written, frames: () => written.split(CLEAR).length - 1 };
}

/** Lets pending stream events run, so the browser has handled the last key before the next one is sent. */
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

async function press(input: PassThrough, ...keys: string[]): Promise<void> {
  for (const key of keys) {
    input.write(key);
    await tick();
  }
}

describe("runBrowser", () => {
  it("draws the list, opens a comparison, and restores the terminal on quit", async () => {
    const { input, output, written } = streams({ tty: true, columns: 60, rows: 12 });
    const done = runBrowser(languages, "en", { input, output });
    await tick();
    expect(written().startsWith(ENTER + CLEAR)).toBe(true);
    expect(written()).toContain("Translation files: 2 languages, source en");

    await press(input, "\x1b[B", "\r");
    expect(written()).toContain("de (1/2)");

    await press(input, "q");
    await done;
    expect(input.setRawMode).toHaveBeenNthCalledWith(1, true);
    expect(input.setRawMode).toHaveBeenLastCalledWith(false);
    expect(input.isPaused()).toBe(true);
    expect(written().endsWith(LEAVE)).toBe(true);
  });

  it("does not change raw mode on a non-TTY input and exits on Ctrl+C", async () => {
    const { input, output, written } = streams();
    const done = runBrowser(languages, "en", { input, output });
    await tick();
    await press(input, "\x03");
    await done;
    expect(input.setRawMode).not.toHaveBeenCalled();
    expect(written().endsWith(LEAVE)).toBe(true);
  });

  it("ignores key events that carry no key", async () => {
    const { input, output, frames } = streams();
    const done = runBrowser(languages, "en", { input, output });
    await tick();
    input.emit("keypress", undefined, undefined);
    expect(frames()).toBe(1);
    await press(input, "q");
    await done;
  });

  it("redraws on resize and stops listening once the browser has exited", async () => {
    const { input, output, frames } = streams({ columns: 40, rows: 10 });
    const done = runBrowser(languages, "en", { input, output });
    await tick();
    output.emit("resize");
    expect(frames()).toBe(2);
    await press(input, "q");
    await done;
    output.emit("resize");
    expect(frames()).toBe(2);
  });

  it("falls back to an 80 by 24 screen when the output reports no size or a zero one", async () => {
    const { input, output, written } = streams();
    const done = runBrowser(languages, "en", { input, output });
    await tick();
    expect(written()).toContain("Enter compare · x prune · t translate · c costs · q quit");
    await press(input, "q");
    await done;

    const zero = streams({ columns: 0, rows: 0 });
    const zeroDone = runBrowser(languages, "en", { input: zero.input, output: zero.output });
    await tick();
    expect(zero.written()).toContain("de  1/2");
    await press(zero.input, "q");
    await zeroDone;
  });

  it("colours the screen on a terminal, unless NO_COLOR is set", async () => {
    const coloured = streams({ tty: true, columns: 60, rows: 12 });
    const colouredDone = runBrowser(languages, "en", { input: coloured.input, output: coloured.output, env: {} });
    await tick();
    expect(coloured.written()).toContain("\x1b[");
    await press(coloured.input, "q");
    await colouredDone;

    const plain = streams({ tty: true, columns: 60, rows: 12 });
    const plainDone = runBrowser(languages, "en", {
      input: plain.input,
      output: plain.output,
      env: { NO_COLOR: "1" },
    });
    await tick();
    expect(plain.written()).not.toMatch(/\[[\d;]*m/);
    await press(plain.input, "q");
    await plainDone;
  });

  it("opens the costs report on c and returns to the language list on escape", async () => {
    const { input, output, written } = streams({ tty: true, columns: 80, rows: 12 });
    const done = runBrowser(languages, "en", { input, output, env: { NO_COLOR: "1" }, costs: NO_COSTS });
    await tick();
    await press(input, "c");
    expect(written()).toContain("No AI calls recorded yet.");
    await press(input, "\x1b");
    expect(written()).toContain("Translation files: 2 languages, source en");
    await press(input, "q");
    await done;
  });

  describe("prune", () => {
    const pending: PruneNotice = {
      status: "ready",
      summary: { orphanedEntries: 1, staleKeys: 0, unconfiguredFiles: 0 },
    };
    const quiet: BrowserData = {
      languages,
      inspector: NO_INSPECTOR,
      notice: { status: "ready", summary: { orphanedEntries: 0, staleKeys: 0, unconfiguredFiles: 0 } },
      report: undefined,
      costs: NO_COSTS,
    };

    it("asks before pruning: x opens the question, y prunes and redraws with the new notice", async () => {
      const prune = vi.fn(() => Promise.resolve(quiet));
      const { input, output, written } = streams({ tty: true, columns: 80, rows: 12 });
      const done = runBrowser(languages, "en", { input, output, env: { NO_COLOR: "1" }, notice: pending, prune });
      await tick();
      expect(written()).toContain("Prune: 1 orphaned entry.");

      await press(input, "x");
      expect(written()).toContain("y prune now · any other key cancel");
      expect(prune).not.toHaveBeenCalled();

      await press(input, "y");
      expect(prune).toHaveBeenCalledOnce();
      expect(written()).toContain("Prune: nothing to remove.");
      expect(written()).toContain("Enter compare · x prune · t translate · c costs · q quit");

      await press(input, "q");
      await done;
    });

    it("cancels the question on any key other than y", async () => {
      const prune = vi.fn(() => Promise.resolve(quiet));
      const { input, output, written } = streams({ tty: true, columns: 80, rows: 12 });
      const done = runBrowser(languages, "en", { input, output, env: { NO_COLOR: "1" }, notice: pending, prune });
      await tick();
      await press(input, "x", "n");
      expect(prune).not.toHaveBeenCalled();
      expect(written().endsWith("Enter compare · x prune · t translate · c costs · q quit")).toBe(true);
      await press(input, "q");
      await done;
    });

    it("shows why the prune failed and keeps the languages", async () => {
      const prune = vi.fn(() => Promise.reject(new Error("disk full")));
      const { input, output, written } = streams({ tty: true, columns: 80, rows: 12 });
      const done = runBrowser(languages, "en", { input, output, env: { NO_COLOR: "1" }, notice: pending, prune });
      await tick();
      await press(input, "x", "y");
      expect(written()).toContain("Prune: unavailable (disk full)");
      expect(written()).toContain("Translation files: 2 languages, source en");
      await press(input, "q");
      await done;
    });

    it("ignores keys while a prune is running", async () => {
      let finish: ((data: BrowserData) => void) | undefined;
      const prune = vi.fn(() => new Promise<BrowserData>((resolve) => (finish = resolve)));
      const { input, output, written } = streams({ tty: true, columns: 80, rows: 12 });
      const done = runBrowser(languages, "en", { input, output, env: { NO_COLOR: "1" }, notice: pending, prune });
      await tick();
      await press(input, "x", "y", "q");
      expect(written().endsWith(LEAVE)).toBe(false);
      finish?.(quiet);
      await tick();
      expect(written()).toContain("Prune: nothing to remove.");
      await press(input, "q");
      await done;
    });

    it("does not offer the prune question without a prune callback or without work to do", async () => {
      const { input, output, written } = streams({ tty: true, columns: 80, rows: 12 });
      const done = runBrowser(languages, "en", { input, output, env: { NO_COLOR: "1" }, notice: pending });
      await tick();
      await press(input, "x");
      expect(written()).not.toContain("y prune now");
      await press(input, "q");
      await done;
    });
  });

  describe("translate", () => {
    it("runs the translation on t, shows progress, then the result and the reloaded languages", async () => {
      let finish: ((data: BrowserData) => void) | undefined;
      const translate = vi.fn(() => new Promise<BrowserData>((resolve) => (finish = resolve)));
      const { input, output, written } = streams({ tty: true, columns: 80, rows: 12 });
      const done = runBrowser(languages, "en", { input, output, env: { NO_COLOR: "1" }, translate });
      await tick();
      await press(input, "t");
      expect(translate).toHaveBeenCalledOnce();
      expect(written()).toContain("Translating every locale...");

      await press(input, "q");
      expect(written().endsWith(LEAVE)).toBe(false);

      finish?.({
        languages,
        inspector: NO_INSPECTOR,
        notice: { status: "ready", summary: { orphanedEntries: 0, staleKeys: 0, unconfiguredFiles: 0 } },
        report: undefined,
        costs: NO_COSTS,
        status: "Translated de.",
      });
      await tick();
      expect(written()).toContain("Translated de.");
      expect(written().slice(written().lastIndexOf(CLEAR))).not.toContain("Translating every locale...");

      await press(input, "q");
      await done;
    });

    it("shows the failure in the status line and keeps the browser open", async () => {
      const translate = vi.fn(() => Promise.reject(new Error("provider offline")));
      const { input, output, written } = streams({ tty: true, columns: 80, rows: 12 });
      const done = runBrowser(languages, "en", { input, output, env: { NO_COLOR: "1" }, translate });
      await tick();
      await press(input, "t");
      expect(written()).toContain("Translation failed: provider offline");
      expect(written()).toContain("Translation files: 2 languages, source en");
      await press(input, "q");
      await done;
    });

    it("ignores t when no translate callback is given, and ignores it on the comparison view", async () => {
      const translate = vi.fn(() =>
        Promise.resolve({ languages, inspector: NO_INSPECTOR, notice: undefined, report: undefined, costs: NO_COSTS }),
      );
      const plain = streams({ tty: true, columns: 80, rows: 12 });
      const plainDone = runBrowser(languages, "en", {
        input: plain.input,
        output: plain.output,
        env: { NO_COLOR: "1" },
      });
      await tick();
      await press(plain.input, "t");
      expect(plain.written()).not.toContain("Translating");
      await press(plain.input, "q");
      await plainDone;

      const { input, output, written } = streams({ tty: true, columns: 80, rows: 12 });
      const done = runBrowser(languages, "en", { input, output, env: { NO_COLOR: "1" }, translate });
      await tick();
      await press(input, "\r", "t");
      expect(translate).not.toHaveBeenCalled();
      expect(written()).not.toContain("Translating");
      await press(input, "q");
      await done;
    });
  });
});
