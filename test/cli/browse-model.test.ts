import path from "node:path";

import { describe, expect, it } from "vitest";

import { NO_COSTS, summarizeCosts } from "../../src/cli/browse-costs.js";
import {
  type BrowseState,
  comparisonRows,
  formatLanguageList,
  hasPruneWork,
  type Inspector,
  type Language,
  messageTotal,
  NO_INSPECTOR,
  type PruneNotice,
  reduceKey,
  renderScreen,
  unavailableNotice,
  withSourceText,
} from "../../src/cli/browse-model.js";
import { createPaint, plainPaint } from "../../src/cli/browse-style.js";
import type { StatsReport } from "../../src/core/stats.js";
import type { RegistryEntry } from "../../src/types.js";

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
const compare = (left: number, right: number, row = 0, preview = true): BrowseState => ({
  view: "compare",
  left,
  right,
  row,
  preview,
});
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
  const report: StatsReport = {
    registry: { total: 3, active: 2, orphaned: 1, byComponent: { Button: 2 }, orphans: [] },
    locales: [
      { locale: "de", translated: 1, total: 2, coverage: 0.5, missing: ["b"], outdated: [], orphanedKeys: [] },
      { locale: "fr", translated: 2, total: 2, coverage: 1, missing: [], outdated: ["a"], orphanedKeys: ["c"] },
    ],
    averageCoverage: 0.75,
  };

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
    const coloured = formatLanguageList(languages, "en", undefined, createPaint(true));
    expect(coloured[0]).toContain("\x1b[");
    expect(coloured.map(stripAnsi)).toEqual(formatLanguageList(languages, "en"));
  });

  it("adds the registry totals, components and per-locale coverage when given a report", () => {
    expect(formatLanguageList(languages, "en", report)).toEqual([
      "Registry: 3 entries (2 active, 1 orphaned) · average coverage 75.0%",
      "By component: Button 2",
      "",
      "en  2/3 translated (source)",
      "de  1/2 translated (50.0%) · 1 missing · 0 outdated · 0 orphaned",
      "fr  2/2 translated (100.0%) · 0 missing · 1 outdated · 1 orphaned",
    ]);
  });

  it("leaves out the components and the average when there are none", () => {
    const bare: StatsReport = {
      registry: { total: 0, active: 0, orphaned: 0, byComponent: {}, orphans: [] },
      locales: [],
      averageCoverage: null,
    };
    expect(formatLanguageList([en], "en", bare)).toEqual([
      "Registry: 0 entries (0 active, 0 orphaned)",
      "",
      "en  2/2 translated (source)",
    ]);
  });
});

describe("reduceKey", () => {
  it("quits on q and Ctrl+C only", () => {
    expect(press(list(0), "q")).toBeNull();
    expect(press(list(0), "c", { ctrl: true })).toBeNull();
    expect(press(list(0), "c")).toEqual({ view: "costs", selected: 0, row: 0 });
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

  it("asks to prune on x only when there is work to prune", () => {
    expect(reduceKey(list(1), { name: "x" }, languages, "en", true)).toEqual({ view: "prune", selected: 1 });
    expect(reduceKey(list(1), { name: "x" }, languages, "en", false)).toEqual(list(1));
  });

  it("returns to the list on any key but q, so the prune question is cancelled", () => {
    const asking: BrowseState = { view: "prune", selected: 2 };
    expect(reduceKey(asking, { name: "n" }, languages, "en", true)).toEqual(list(2));
    expect(reduceKey(asking, { name: "escape" }, languages, "en", true)).toEqual(list(2));
    expect(reduceKey(asking, { name: "q" }, languages, "en", true)).toBeNull();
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

  it("toggles the details pane on p without moving the cursor or the files", () => {
    expect(press(compare(0, 1, 1), "p")).toEqual(compare(0, 1, 1, false));
    expect(press(compare(0, 1, 1, false), "p")).toEqual(compare(0, 1, 1));
  });
});

describe("prune notices", () => {
  const ready = (orphanedEntries: number, staleKeys: number, unconfiguredFiles: number): PruneNotice => ({
    status: "ready",
    summary: { orphanedEntries, staleKeys, unconfiguredFiles },
  });

  it("offers a prune only when the evaluation found something to remove", () => {
    expect(hasPruneWork(undefined)).toBe(false);
    expect(hasPruneWork({ status: "unavailable", message: "no config" })).toBe(false);
    expect(hasPruneWork(ready(0, 0, 0))).toBe(false);
    expect(hasPruneWork(ready(0, 1, 0))).toBe(true);
    expect(hasPruneWork(ready(1, 0, 0))).toBe(true);
  });

  it("describes a failed evaluation by its message", () => {
    expect(unavailableNotice(new Error("bad config"))).toEqual({ status: "unavailable", message: "bad config" });
    expect(unavailableNotice("oops")).toEqual({ status: "unavailable", message: "oops" });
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

  it("draws the status of the last translation run above the key hints", () => {
    const lines = renderScreen(
      list(0),
      languages,
      "en",
      size,
      plainPaint,
      NO_INSPECTOR,
      undefined,
      undefined,
      "Translated de.",
    )
      .split("\n")
      .map((line) => line.trimEnd());
    const index = lines.indexOf("Translated de.");
    expect(index).toBeGreaterThan(-1);
    expect(index).toBeLessThan(lines.length - 1);
    expect(lines.at(-1)).toContain("t translate");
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

  it("shows the prune notice above the language list", () => {
    const notice = (value: PruneNotice | undefined): string | undefined =>
      renderScreen(list(0), languages, "en", size, plainPaint, NO_INSPECTOR, value).split("\n")[1];
    expect(notice(undefined)).toBe("");
    expect(notice({ status: "ready", summary: { orphanedEntries: 0, staleKeys: 0, unconfiguredFiles: 0 } })).toBe(
      "Prune: nothing to remove.",
    );
    expect(notice({ status: "ready", summary: { orphanedEntries: 1, staleKeys: 2, unconfiguredFiles: 1 } })).toBe(
      "Prune: 1 orphaned entry, 2 stale keys, 1 unconfigured locale file.",
    );
    expect(notice({ status: "ready", summary: { orphanedEntries: 2, staleKeys: 0, unconfiguredFiles: 0 } })).toBe(
      "Prune: 2 orphaned entries.",
    );
    expect(notice({ status: "unavailable", message: "no config" })).toBe("Prune: unavailable (no config)");
  });

  it("asks for confirmation on the prune view, with the cursor kept on the language", () => {
    const text = renderScreen({ view: "prune", selected: 1 }, languages, "en", size);
    expect(text).toContain("› de");
    expect(text.split("\n").at(-1)).toBe("y prune now · any other key cancel");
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
    expect(lines.some((line) => line.startsWith("no messages in either file."))).toBe(true);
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

describe("details pane", () => {
  const size = { width: 80, height: 24 };
  const sourceText = "const a = 1;\nconst b = 2;\nconst c = 3;\n";
  const pageFile = path.join(import.meta.dirname, "page.ts");
  const entryAt = (start: number | string, extra: Partial<RegistryEntry> = {}): RegistryEntry => ({
    id: "a",
    source: "Hello",
    component: "Page",
    fingerprint: "f",
    location: `${pageFile}:${start}`,
    status: "active",
    firstSeen: "2024-01-02T10:00:00.000Z",
    lastSeen: "2024-03-04T10:00:00.000Z",
    ...extra,
  });
  const inspectorWith = (entry: RegistryEntry | undefined, text: string | undefined): Inspector => ({
    entry: () => entry,
    readSource: () => text,
  });
  const pageInspector = inspectorWith(entryAt(13), sourceText);
  const screen = (inspector: Inspector, dims = size, paint = plainPaint, all = languages) =>
    renderScreen(compare(0, 1), all, "en", dims, paint, inspector);

  it("shows the registry facts of the selected message and the file it sits in", () => {
    const text = screen(inspectorWith(entryAt(13, { hint: "Use the count", autoPlural: true }), sourceText));
    expect(text.split("\n")[0]).toContain("Details");
    expect(text).toMatch(/component +Page/);
    expect(text).toMatch(/status +active/);
    expect(text).toMatch(/first seen +2024-01-02/);
    expect(text).toMatch(/last seen +2024-03-04/);
    expect(text).toMatch(/hint +Use the count/);
    expect(text).toMatch(/plural +automatic/);
    expect(text).toMatch(/file +\S*page\.ts/);
    expect(text).toMatch(/line +2/);
  });

  it("previews the source with the line the message sits on numbered and marked", () => {
    const lines = screen(pageInspector).split("\n");
    expect(lines.some((line) => line.includes("  1 const a = 1;"))).toBe(true);
    expect(lines.some((line) => line.includes("› 2 const b = 2;"))).toBe(true);
  });

  it("keeps the target line inside a window of a long source file", () => {
    const long = Array.from({ length: 50 }, (_, i) => `line ${i + 1}`).join("\n");
    const lines = screen(inspectorWith(entryAt(long.indexOf("line 40")), long)).split("\n");
    expect(lines.some((line) => line.includes("› 40 line 40"))).toBe(true);
  });

  it("marks the target line in the focus colour without changing the plain text", () => {
    const coloured = screen(pageInspector, size, createPaint(true));
    expect(coloured).toContain("\x1b[1;33m");
    expect(stripAnsi(coloured)).toBe(screen(pageInspector));
  });

  it("says when the registry does not list the message", () => {
    expect(screen(NO_INSPECTOR)).toContain("(not in the registry)");
  });

  it("says when the source file cannot be read", () => {
    const text = screen(inspectorWith(entryAt(13), undefined));
    expect(text).toContain("(source file cannot be read)");
    expect(text).toMatch(/line +unknown/);
  });

  it.each([9999, -1, Number.NaN])("says when the recorded location %s is not inside the file", (start) => {
    expect(screen(inspectorWith(entryAt(start), sourceText))).toContain("(the file is shorter");
  });

  it("hides the pane when the terminal is too narrow to fit it beside both columns", () => {
    const text = screen(pageInspector, { width: 50, height: 24 });
    expect(text).not.toContain("Details");
    expect(text).not.toContain("preview");
  });

  it("says so when the comparison has no message to show", () => {
    const empty = [language("en"), language("de")];
    expect(screen(pageInspector, size, plainPaint, empty)).toContain("No message selected.");
  });

  it("hides the pane when the preview is off and gives the translation columns the full width", () => {
    const text = renderScreen(compare(0, 1, 0, false), languages, "en", size, plainPaint, pageInspector);
    expect(text).not.toContain("Details");
    expect(text).not.toContain("preview");
    expect(text.split("\n")[0].indexOf("│")).toBe(40);
  });

  it("offers the preview toggle in the key hints", () => {
    const wide = { width: 120, height: 24 };
    expect(screen(pageInspector, wide).split("\n").at(-1)).toContain("p toggle preview");
  });
});

describe("costs view", () => {
  const size = { width: 80, height: 24 };
  const costs = summarizeCosts([
    {
      id: "1",
      at: "2026-11-03T10:00:00.000Z",
      sourceLocale: "en",
      locale: "de",
      provider: "openai",
      model: "gpt-4o",
      ids: ["a"],
      inputTokens: 1000,
      outputTokens: 200,
      cost: 0.25,
    },
    {
      id: "2",
      at: "2026-12-01T10:00:00.000Z",
      sourceLocale: "en",
      locale: "fr",
      provider: "openai",
      model: "gpt-4o",
      ids: ["b"],
      inputTokens: 500,
      outputTokens: 100,
      cost: undefined,
    },
  ]);
  const costsState = (row = 0): BrowseState => ({ view: "costs", selected: 2, row });
  const pressCosts = (state: BrowseState, name: string) => reduceKey(state, { name }, languages, "en", false, costs);

  it("opens on c from the language list and returns to the same language on escape", () => {
    expect(press(list(2), "c")).toEqual({ view: "costs", selected: 2, row: 0 });
    expect(pressCosts(costsState(4), "escape")).toEqual(list(2));
    expect(pressCosts(costsState(4), "backspace")).toEqual(list(2));
  });

  it("scrolls the report and keeps the row inside its lines", () => {
    expect(pressCosts(costsState(0), "up")).toEqual(costsState(0));
    expect(pressCosts(costsState(0), "down")).toEqual(costsState(1));
    expect(pressCosts(costsState(1), "k")).toEqual(costsState(0));
    expect(pressCosts(costsState(0), "pagedown")).toEqual(costsState(10));
    expect(pressCosts(costsState(10), "pageup")).toEqual(costsState(0));
    expect(pressCosts(costsState(0), "end")).toEqual(costsState(14));
    expect(pressCosts(costsState(14), "down")).toEqual(costsState(14));
    expect(pressCosts(costsState(14), "home")).toEqual(costsState(0));
    expect(pressCosts(costsState(0), "x")).toEqual(costsState(0));
  });

  it("draws the totals, the models and the months, with the cost of unpriced calls counted", () => {
    const text = stripAnsi(
      renderScreen(
        costsState(),
        languages,
        "en",
        size,
        plainPaint,
        NO_INSPECTOR,
        undefined,
        undefined,
        undefined,
        costs,
      ),
    );
    expect(text).toContain("Costs  estimated USD");
    expect(text).toContain("calls      2");
    expect(text).toContain("cost       $0.250000 (+1 unpriced)");
    expect(text).toContain("Models");
    expect(text).toContain("Months (UTC)");
    expect(text).toContain("2026-11");
    expect(text).toContain("2026-12");
    expect(text).toContain("Esc languages");
  });

  it("says so when no call has been recorded", () => {
    const text = renderScreen(
      costsState(),
      languages,
      "en",
      size,
      plainPaint,
      NO_INSPECTOR,
      undefined,
      undefined,
      undefined,
      NO_COSTS,
    );
    expect(text).toContain("No AI calls recorded yet.");
    expect(text).not.toContain("Totals");
  });

  it("shows the cost as unknown when no call has a price", () => {
    const unpriced = summarizeCosts([
      {
        id: "1",
        at: "2026-11-03T10:00:00.000Z",
        sourceLocale: "en",
        locale: "de",
        provider: "openai",
        model: "x",
        ids: ["a"],
      },
    ]);
    const text = renderScreen(
      costsState(),
      languages,
      "en",
      size,
      plainPaint,
      NO_INSPECTOR,
      undefined,
      undefined,
      undefined,
      unpriced,
    );
    expect(text).toContain("cost       unknown");
  });

  it("advertises the costs view in the language list footer", () => {
    expect(renderScreen(list(0), languages, "en", size)).toContain("c costs");
  });
});
