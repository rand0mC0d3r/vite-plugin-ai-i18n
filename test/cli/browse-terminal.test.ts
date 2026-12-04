import { PassThrough } from "node:stream";

import { describe, expect, it, vi } from "vitest";

import type { Language } from "../../src/cli/browse-model.js";
import { runBrowser } from "../../src/cli/browse-terminal.js";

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
    expect(written()).toContain("Enter compare · q quit");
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
});
