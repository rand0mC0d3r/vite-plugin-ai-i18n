import { describe, expect, it } from "vitest";

import {
  type BrowseState,
  comparisonRows,
  formatLanguageList,
  type Language,
  messageTotal,
  reduceKey,
  renderScreen,
  withSourceText,
} from "../../src/cli/browse-model.js";
import { createPaint } from "../../src/cli/browse-style.js";

const stripAnsi = (text: string): string =>
  text.replaceAll(new RegExp(`${String.fromCharCode(27)}\\[[\\d;]*m`, "g"), "");

const language = (locale: string, messages: Record<string, string> = {}, sources: Record<string, string> = {}) => ({
  locale,
  file: { messages, sources },
});

const en = language("en", { a: "Hello", b: "Bye" }, { a: "Hello", b: "Bye" });
const de = language("de", { a: "Hallo" }, { a: "Hello" });
const fr = language("fr", { a: "Bonjour", c: "Merci" }, { c: "Thanks" });
const languages: Language[] = [en, de, fr];

const list = (selected: number): BrowseState => ({ view: "languages", selected });
const compare = (left: number, right: number, row = 0): BrowseState => ({ view: "compare", left, right, row });
const press = (state: BrowseState, name: string, extra: { ctrl?: boolean; shift?: boolean } = {}, all = languages) =>
  reduceKey(state, { name, ...extra }, all, "en");

describe("comparisonRows", () => {
  it("unions the IDs of both files in left-first order, with each side's text", () => {
    expect(comparisonRows(en.file, de.file)).toEqual([
      { id: "a", source: "Hello", left: "Hello", right: "Hallo" },
      { id: "b", source: "Bye", left: "Bye", right: undefined },
    ]);
  });

  it("takes the source from the right file when the left one does not record it", () => {
    expect(comparisonRows(de.file, fr.file)).toContainEqual({
      id: "c",
      source: "Thanks",
      left: undefined,
      right: "Merci",
    });
  });

  it("ignores inherited object properties when looking up an ID", () => {
    const left = { messages: {}, sources: {} };
    const right = { messages: { toString: "text" }, sources: {} };
    expect(comparisonRows(left, right)).toEqual([
      { id: "toString", source: undefined, left: undefined, right: "text" },
    ]);
  });
});

describe("withSourceText", () => {
  it("fills the source language's missing messages from the sources other files record", () => {
    const sparse = [language("en", { a: "Hello" }, { a: "Hello", b: "Bye" }), de, fr];
    const filled = withSourceText(sparse, "en");
    expect(filled[0].file.messages).toEqual({ a: "Hello", b: "Bye", c: "Thanks" });
    expect(filled[1]).toBe(de);
    expect(messageTotal(filled)).toBe(3);
  });

  it("keeps the source language's own text when it differs from the recorded source", () => {
    const edited = [language("en", { a: "Hi" }), language("de", {}, { a: "Hello" })];
    expect(withSourceText(edited, "en")[0].file.messages).toEqual({ a: "Hi" });
  });

  it("leaves the list unchanged when the source locale is not present", () => {
    expect(withSourceText(languages, "xx")).toEqual(languages);
  });
});

describe("messageTotal and formatLanguageList", () => {
  it("counts distinct IDs across every language", () => {
    expect(messageTotal(languages)).toBe(3);
    expect(messageTotal([])).toBe(0);
  });

  it("aligns the tags and marks only the source language", () => {
    expect(formatLanguageList(languages, "en")).toEqual([
      "en  2/3 translated (source)",
      "de  1/3 translated",
      "fr  2/3 translated",
    ]);
  });

  it("returns no lines for an empty list", () => {
    expect(formatLanguageList([], "en")).toEqual([]);
  });

  it("colours the list only when given a colouring paint", () => {
    const coloured = formatLanguageList(languages, "en", createPaint(true));
    expect(coloured[0]).toContain("\x1b[");
    expect(coloured.map(stripAnsi)).toEqual(formatLanguageList(languages, "en"));
  });
});

describe("reduceKey", () => {
  it("quits on q and Ctrl+C only", () => {
    expect(press(list(0), "q")).toBeNull();
    expect(press(list(0), "c", { ctrl: true })).toBeNull();
    expect(press(list(0), "c")).toEqual(list(0));
    expect(press(list(0), "x", { ctrl: true })).toEqual(list(0));
  });

  it("moves the cursor in the list and clamps it at both ends", () => {
    expect(press(list(0), "down")).toEqual(list(1));
    expect(press(list(1), "j")).toEqual(list(2));
    expect(press(list(2), "down")).toEqual(list(2));
    expect(press(list(0), "up")).toEqual(list(0));
    expect(press(list(2), "k")).toEqual(list(1));
  });

  it("ignores other keys in the list", () => {
    expect(press(list(1), "x")).toEqual(list(1));
  });

  it("opens the comparison with the source language on the right", () => {
    expect(press(list(1), "return")).toEqual(compare(1, 0));
    expect(press(list(2), "enter")).toEqual(compare(2, 0));
  });

  it("opens the comparison with the next language when the selected one is the source", () => {
    expect(press(list(0), "return")).toEqual(compare(0, 1));
  });

  it("wraps to the next language when the source locale is not in the list", () => {
    const noSource = (state: BrowseState) => reduceKey(state, { name: "return" }, languages, "xx");
    expect(noSource(list(1))).toEqual(compare(1, 2));
    expect(noSource(list(2))).toEqual(compare(2, 0));
  });

  it("moves one row at a time, page by page, and to both ends", () => {
    const rows = 25;
    const many = [language("en", Object.fromEntries(Array.from({ length: rows }, (_, i) => [`k${i}`, "x"]))), de];
    const at = (row: number) => compare(0, 1, row);
    expect(press(at(0), "down", {}, many)).toEqual(at(1));
    expect(press(at(1), "j", {}, many)).toEqual(at(2));
    expect(press(at(0), "up", {}, many)).toEqual(at(0));
    expect(press(at(2), "k", {}, many)).toEqual(at(1));
    expect(press(at(0), "pagedown", {}, many)).toEqual(at(10));
    expect(press(at(20), "pagedown", {}, many)).toEqual(at(25));
    expect(press(at(5), "pageup", {}, many)).toEqual(at(0));
    expect(press(at(3), "end", {}, many)).toEqual(at(25));
    expect(press(at(3), "home", {}, many)).toEqual(at(0));
  });

  it("keeps the row within an empty comparison", () => {
    const empty = [language("en"), language("de")];
    expect(press(compare(0, 1), "down", {}, empty)).toEqual(compare(0, 1, 0));
    expect(press(compare(0, 1), "end", {}, empty)).toEqual(compare(0, 1, 0));
  });

  it("changes the left file with left and right arrows, wrapping at both ends", () => {
    expect(press(compare(0, 1), "right")).toEqual(compare(1, 1));
    expect(press(compare(2, 1), "right")).toEqual(compare(0, 1));
    expect(press(compare(0, 1), "left")).toEqual(compare(2, 1));
  });

  it("re-clamps the row when the new pair has fewer rows", () => {
    expect(press(compare(2, 0, 2), "left")).toEqual(compare(1, 0, 1));
  });

  it("changes the right file with Tab and Shift+Tab, wrapping at both ends", () => {
    expect(press(compare(0, 1), "tab")).toEqual(compare(0, 2));
    expect(press(compare(0, 2), "tab")).toEqual(compare(0, 0));
    expect(press(compare(0, 0), "tab", { shift: true })).toEqual(compare(0, 2));
    expect(press(compare(0, 2), "tab", { shift: true })).toEqual(compare(0, 1));
  });

  it("goes back to the list at the left language on Escape or Backspace", () => {
    expect(press(compare(2, 0, 1), "escape")).toEqual(list(2));
    expect(press(compare(1, 0), "backspace")).toEqual(list(1));
  });

  it("ignores other keys in the comparison", () => {
    expect(press(compare(0, 1, 1), "x")).toEqual(compare(0, 1, 1));
  });
});

describe("renderScreen", () => {
  const size = { width: 80, height: 24 };

  it("draws the language list with the cursor on the selected language and the key hints", () => {
    const lines = renderScreen(list(1), languages, "en", size)
      .split("\n")
      .map((line) => line.trimEnd());
    expect(lines[0]).toBe("Translation files: 3 languages, source en");
    expect(lines).toContain("› de  1/3 translated");
    expect(lines).toContain("  en  2/3 translated (source)");
    expect(lines.at(-1)).toContain("Enter compare");
  });

  it("scrolls the language list so the selected language stays visible", () => {
    const many = Array.from({ length: 30 }, (_, i) => language(`l${i}`));
    const lines = renderScreen(list(20), many, "en", { width: 80, height: 10 }).split("\n");
    expect(lines.some((line) => line.startsWith("› l20"))).toBe(true);
    expect(lines.some((line) => line.trimStart().startsWith("l0 "))).toBe(false);
  });

  it("truncates text that does not fit the width", () => {
    const wide = [language("en", { a: "x".repeat(60) }), language("de")];
    const lines = renderScreen(compare(0, 1), wide, "en", { width: 30, height: 24 }).split("\n");
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(30);
    expect(lines.some((line) => line.endsWith("…"))).toBe(true);
  });

  it("draws two files side by side with translation counts and a marker for missing text", () => {
    const text = renderScreen(compare(0, 1), languages, "en", size);
    const lines = text.split("\n");
    expect(lines[0]).toContain("en (2/3)");
    expect(lines[0]).toContain("de (1/3)");
    expect(text).toContain("Hello");
    expect(text).toContain("Hallo");
    expect(text).toContain("(missing)");
    expect(lines.at(-2)).toBe("source: Hello");
  });

  it("shows the source of the row under the cursor", () => {
    const lines = renderScreen(compare(0, 1, 1), languages, "en", size).split("\n");
    expect(lines.at(-2)).toBe("source: Bye");
  });

  it("says when the source was not recorded", () => {
    const orphan = [language("x", { q: "Q" }), en];
    const lines = renderScreen(compare(0, 1), orphan, "en", size).split("\n");
    expect(lines.at(-2)).toBe("source: (not recorded)");
  });

  it("collapses line breaks in translations", () => {
    const multi = [language("en", { a: "Line one\nLine two" }), language("de")];
    expect(renderScreen(compare(0, 1), multi, "en", size)).toContain("Line one Line two");
  });

  it("explains an empty comparison", () => {
    const empty = [language("en"), language("de")];
    const lines = renderScreen(compare(0, 1), empty, "en", size).split("\n");
    expect(lines).toContain("no messages in either file.");
    expect(lines.at(-2)).toBe("");
  });

  it("scrolls the comparison rows so the cursor row stays visible", () => {
    const many = [language("en", Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, `v${i}`]))), de];
    const text = renderScreen(compare(0, 1, 25), many, "en", { width: 80, height: 12 });
    expect(text).toContain("v25");
    expect(text).not.toContain("v0 ");
  });

  it("colours the screens without changing their plain text, including when truncated", () => {
    const paint = createPaint(true);
    for (const state of [list(1), compare(0, 1, 1)]) {
      for (const dims of [size, { width: 30, height: 8 }]) {
        const coloured = renderScreen(state, languages, "en", dims, paint);
        expect(coloured).toContain("\x1b[");
        expect(stripAnsi(coloured)).toBe(renderScreen(state, languages, "en", dims));
      }
    }
  });

  it("marks progress, missing translations and the cursor row with their own colours", () => {
    const paint = createPaint(true);
    expect(renderScreen(list(0), languages, "en", size, paint)).toContain("\x1b[33m2/3\x1b[39m");
    const text = renderScreen(compare(0, 1, 1), languages, "en", size, paint);
    expect(text).toContain("\x1b[3;31m(missing)\x1b[23;39m");
    expect(text).toContain("\x1b[7m");
  });
});
