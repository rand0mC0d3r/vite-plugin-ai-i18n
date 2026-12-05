import path from "node:path";

import type { LocaleStats, StatsReport } from "../core/stats.js";
import { parseLocation } from "../identity/registry.js";
import type { LocaleFile } from "../io/store.js";
import type { Catalog, RegistryEntry } from "../types.js";
import { type CostRow, type CostSummary, type CostTotals, NO_COSTS } from "./browse-costs.js";
import { type Paint, plainPaint, type Role } from "./browse-style.js";

/**
 * What the comparison shows about the selected message beyond its translations, read from the registry and the source
 * files.
 */
export interface Inspector {
  /** The registry entry for a message ID, or `undefined` when the registry does not list it. */
  entry(id: string): RegistryEntry | undefined;
  /** The text of a source file, or `undefined` when it cannot be read. */
  readSource(file: string): string | undefined;
}

/** An inspector with no registry and no source files, used when the browser is given none. */
export const NO_INSPECTOR: Inspector = { entry: () => undefined, readSource: () => undefined };

/** A language and its parsed `locales/<locale>.json`. */
export interface Language {
  locale: string;
  file: LocaleFile;
}

/** One message in the side-by-side view. `left` and `right` are `undefined` where that language has no translation. */
export interface ComparisonRow {
  id: string;
  /** Source text recorded by either file, used as the reference for the translations. */
  source: string | undefined;
  left: string | undefined;
  right: string | undefined;
}

/**
 * The screen being shown: the language list, the same list asking to confirm a prune, two languages side by side with
 * the cursor on one row, or the costs report scrolled to a line. `selected` is the language to return to.
 */
export type BrowseState =
  | { view: "languages"; selected: number }
  | { view: "prune"; selected: number }
  | { view: "compare"; left: number; right: number; row: number; preview: boolean }
  | { view: "costs"; selected: number; row: number };

type CompareState = Extract<BrowseState, { view: "compare" }>;
type CostsState = Extract<BrowseState, { view: "costs" }>;

/** What `prune` would remove, counted by {@link PrunePlan}-style totals. */
export interface PruneSummary {
  orphanedEntries: number;
  staleKeys: number;
  unconfiguredFiles: number;
}

/** The start-up evaluation of `prune`, shown above the language list. */
export type PruneNotice = { status: "ready"; summary: PruneSummary } | { status: "unavailable"; message: string };

/** Turns a failed evaluation into a notice that the list can still show. */
export function unavailableNotice(error: unknown): PruneNotice {
  return { status: "unavailable", message: error instanceof Error ? error.message : String(error) };
}

/** `true` when `prune` would remove something, so the browser can offer it. */
export function hasPruneWork(notice: PruneNotice | undefined): boolean {
  if (notice?.status !== "ready") return false;
  const { orphanedEntries, staleKeys, unconfiguredFiles } = notice.summary;
  return orphanedEntries + staleKeys + unconfiguredFiles > 0;
}

/** A keypress from `node:readline`'s `keypress` event. Only the fields the browser reads are declared. */
export interface BrowseKey {
  name?: string;
  ctrl?: boolean;
  shift?: boolean;
}

export interface ScreenSize {
  width: number;
  height: number;
}

/** Rows moved by PageUp and PageDown. */
const PAGE_SIZE = 10;
/**
 * Lines drawn around the language list: a header, the prune notice, the registry totals, the components, the status
 * line, two blank lines and the key hints.
 */
const LANGUAGE_CHROME = 8;
/** Lines drawn around the comparison rows: column headings, two rules, the source line and the key hints. */
const COMPARE_CHROME = 5;
/** Lines drawn around the costs report: the heading, two rules and the key hints. */
const COSTS_CHROME = 4;
/** Width of the cursor marker that starts each row. */
const GUTTER = 2;
const SEPARATOR = " │ ";
/** Bounds on the details pane, and the narrowest translation column that still leaves room for it. */
const PANE_MIN = 24;
const PANE_MAX = 48;
const MIN_PANE_COLUMN = 12;
/** Width of the labels in the details pane. */
const LABEL_WIDTH = 11;
const MISSING = "(missing)";
const CURSOR = "› ";
const NO_CURSOR = "  ";

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);
const wrap = (value: number, count: number): number => (value + count) % count;
const flatten = (text: string): string => text.replace(/\s*\r?\n\s*/g, " ");

/** The `[start, end)` slice of `total` rows that keeps `selected` in view, centred where possible. */
function windowAround(selected: number, total: number, visible: number): { start: number; end: number } {
  const size = Math.max(1, visible);
  const start = clamp(selected - Math.floor(size / 2), 0, Math.max(0, total - size));
  return { start, end: Math.min(total, start + size) };
}

/** Looks up an ID with an own-property check, so IDs such as `constructor` never resolve to a prototype member. */
function lookup(catalog: Catalog, id: string): string | undefined {
  return Object.hasOwn(catalog, id) ? catalog[id] : undefined;
}

/** Builds the side-by-side rows: every message ID from either language, left-hand file order first. */
export function comparisonRows(left: LocaleFile, right: LocaleFile): ComparisonRow[] {
  const ids = new Set([...Object.keys(left.messages), ...Object.keys(right.messages)]);
  return [...ids].map((id) => ({
    id,
    source: lookup(left.sources, id) ?? lookup(right.sources, id),
    left: lookup(left.messages, id),
    right: lookup(right.messages, id),
  }));
}

/**
 * Number of distinct message IDs across all languages. It is the denominator for each language's progress, so a
 * language is complete when it has every ID that any language has.
 */
export function messageTotal(languages: Language[]): number {
  return new Set(languages.flatMap(({ file }) => Object.keys(file.messages))).size;
}

const translatedCount = ({ file }: Language): number => Object.keys(file.messages).length;

/**
 * Gives the source language the text of every message that the other languages record in `sources`. The source file
 * stores only some messages, so without this its column and progress would look incomplete. Its own text still wins.
 */
export function withSourceText(languages: Language[], sourceLocale: string): Language[] {
  const sourceText = new Map<string, string>();
  for (const { file } of languages) {
    for (const [id, text] of Object.entries(file.sources)) if (!sourceText.has(id)) sourceText.set(id, text);
  }
  const fallback = Object.fromEntries(sourceText);
  return languages.map((language) =>
    language.locale === sourceLocale
      ? { ...language, file: { ...language.file, messages: { ...fallback, ...language.file.messages } } }
      : language,
  );
}

/** A run of text drawn in one role. Segments without a role are drawn as they are. */
interface Segment {
  role?: Role | undefined;
  text: string;
}

/** Draws the segments with `paint`. With `plainPaint` this is the plain text. */
const paintSegments = (segments: Segment[], paint: Paint): string =>
  segments.map(({ role, text }) => (role === undefined ? text : paint(role, text))).join("");

const textLength = (segments: Segment[]): number => segments.reduce((sum, { text }) => sum + text.length, 0);

/** Flattens the segments onto one line and shortens them to `width` characters, ending with an ellipsis when cut. */
function clip(segments: Segment[], width: number): Segment[] {
  const flat = segments.map(({ role, text }) => ({ role, text: flatten(text) }));
  if (textLength(flat) <= width) return flat;
  const kept: Segment[] = [];
  let budget = Math.max(0, width - 1);
  for (const segment of flat) {
    const text = segment.text.slice(0, budget);
    if (text.length > 0) kept.push({ role: segment.role, text });
    budget -= text.length;
  }
  return [...kept, { role: kept.at(-1)?.role, text: "…" }];
}

/** Clips the segments to `width` and pads them with spaces, so that a cell always takes exactly `width` columns. */
function fit(segments: Segment[], width: number): Segment[] {
  const clipped = clip(segments, width);
  const used = textLength(clipped);
  return used < width ? [...clipped, { text: " ".repeat(width - used) }] : clipped;
}

const screenLine = (segments: Segment[], width: number, paint: Paint): string =>
  paintSegments(clip(segments, width), paint);

/** One row of a list. The selected row gets the cursor marker, and its content is drawn inverted. */
function listRow(selected: boolean, content: Segment[], paint: Paint): string {
  if (!selected) return NO_CURSOR + paintSegments(content, paint);
  return paint("cursor", CURSOR) + paint("selected", paintSegments(content, paint));
}

/** Key hints: each key is highlighted and its label dimmed. */
function hints(items: [key: string, label: string][]): Segment[] {
  const segments: Segment[] = [];
  for (const [index, [key, label]] of items.entries()) {
    if (index > 0) segments.push({ role: "hint", text: " · " });
    segments.push({ role: "key", text: key }, { role: "hint", text: label });
  }
  return segments;
}

/** The colour of a language's progress: empty, complete, or partial in between. */
function progressRole(translated: number, total: number): Role {
  if (translated === 0) return "empty";
  return translated === total ? "complete" : "partial";
}

const percent = (coverage: number): string => `${(coverage * 100).toFixed(1)}%`;

/** A locale's coverage of the active registry entries, and how many of them are missing, outdated or orphaned. */
function coverageSegments(stats: LocaleStats): Segment[] {
  return [
    { text: ` (${percent(stats.coverage)})` },
    {
      text: ` · ${stats.missing.length} missing · ${stats.outdated.length} outdated · ${stats.orphanedKeys.length} orphaned`,
    },
  ];
}

/**
 * Each language's line in the list: tag, progress (coloured by how complete it is) and a marker on the source. With a
 * registry report, a translated language's progress is counted against the active registry entries, and its coverage,
 * missing, outdated and orphaned counts follow it. The source language has no such counts.
 */
function languageSegments(languages: Language[], sourceLocale: string, report?: StatsReport): Segment[][] {
  const total = messageTotal(languages);
  const width = Math.max(...languages.map(({ locale }) => locale.length));
  return languages.map((language) => {
    const marker: Segment[] = language.locale === sourceLocale ? [{ role: "source", text: " (source)" }] : [];
    const stats = report?.locales.find(({ locale }) => locale === language.locale);
    const progress: Segment[] =
      stats === undefined
        ? [
            { role: progressRole(translatedCount(language), total), text: `${translatedCount(language)}/${total}` },
            { text: " translated" },
          ]
        : [
            { role: progressRole(stats.translated, stats.total), text: `${stats.translated}/${stats.total}` },
            { text: " translated" },
            ...coverageSegments(stats),
          ];
    return [{ role: "language", text: language.locale.padEnd(width) }, { text: "  " }, ...progress, ...marker];
  });
}

/** The registry's totals and the average coverage across locales. Empty without a registry report. */
function registrySegments(report: StatsReport | undefined): Segment[] {
  if (report === undefined) return [];
  const { total, active, orphaned } = report.registry;
  const average =
    report.averageCoverage === null ? [] : [{ text: ` · average coverage ${percent(report.averageCoverage)}` }];
  return [
    { role: "title", text: "Registry:" },
    { text: ` ${total} entries (${active} active, ${orphaned} orphaned)` },
    ...average,
  ];
}

/** How many active registry entries each component has. Empty when there are none. */
function componentSegments(report: StatsReport | undefined): Segment[] {
  const components = Object.entries(report?.registry.byComponent ?? {}).sort(([a], [b]) => a.localeCompare(b));
  if (components.length === 0) return [];
  return [
    { role: "hint", text: "By component:" },
    { text: ` ${components.map(([name, count]) => `${name} ${count}`).join(", ")}` },
  ];
}

/**
 * One aligned line per language: tag, progress, coverage and a marker on the source language. With a registry report,
 * the registry totals and components come first, followed by a blank line.
 */
export function formatLanguageList(
  languages: Language[],
  sourceLocale: string,
  report?: StatsReport,
  paint: Paint = plainPaint,
): string[] {
  const rows = languageSegments(languages, sourceLocale, report).map((segments) => paintSegments(segments, paint));
  if (report === undefined) return rows;
  const header = [registrySegments(report), componentSegments(report)]
    .filter((segments) => segments.length > 0)
    .map((segments) => paintSegments(segments, paint));
  return [...header, "", ...rows];
}

/**
 * Applies one keypress and returns the next screen, or `null` when the user quits. In the language list, Enter opens
 * the comparison with the source language on the right, or the next language when the selected one is the source, x
 * asks to prune when `canPrune` is set, t translates every locale, and c opens the costs report. The prune question is
 * answered by the browser itself: y runs the prune, and any other key cancels. In the comparison, ←/→ change the left
 * language, Tab and Shift+Tab change the right one, p shows or hides the details pane, and Escape or Backspace go back
 * to the list. In the costs report, the arrow and page keys scroll, and Escape or Backspace go back to the list.
 */
export function reduceKey(
  state: BrowseState,
  key: BrowseKey,
  languages: Language[],
  sourceLocale: string,
  canPrune = false,
  costs: CostSummary = NO_COSTS,
): BrowseState | null {
  if (key.name === "q" || (key.ctrl === true && key.name === "c")) return null;
  if (state.view === "compare") return reduceComparison(state, key, languages);
  if (state.view === "costs") return reduceCosts(state, key, costs);
  if (state.view === "prune") return { view: "languages", selected: state.selected };
  return reduceLanguages(state.selected, key, languages, sourceLocale, canPrune);
}

function reduceLanguages(
  selected: number,
  key: BrowseKey,
  languages: Language[],
  sourceLocale: string,
  canPrune: boolean,
): BrowseState {
  const last = languages.length - 1;
  switch (key.name) {
    case "up":
    case "k":
      return { view: "languages", selected: clamp(selected - 1, 0, last) };
    case "down":
    case "j":
      return { view: "languages", selected: clamp(selected + 1, 0, last) };
    case "return":
    case "enter":
      return last < 0 ? { view: "languages", selected } : openComparison(selected, languages, sourceLocale);
    case "x":
      return canPrune ? { view: "prune", selected } : { view: "languages", selected };
    case "c":
      return { view: "costs", selected, row: 0 };
    default:
      return { view: "languages", selected };
  }
}

function openComparison(selected: number, languages: Language[], sourceLocale: string): CompareState {
  const source = languages.findIndex(({ locale }) => locale === sourceLocale);
  const right = source !== -1 && source !== selected ? source : wrap(selected + 1, languages.length);
  return { view: "compare", left: selected, right, row: 0, preview: true };
}

function lastRow(languages: Language[], left: number, right: number): number {
  return Math.max(0, comparisonRows(languages[left].file, languages[right].file).length - 1);
}

function reduceComparison(state: CompareState, key: BrowseKey, languages: Language[]): BrowseState {
  const count = languages.length;
  const last = lastRow(languages, state.left, state.right);
  const moveTo = (row: number): CompareState => ({ ...state, row: clamp(row, 0, last) });
  const selectFiles = (left: number, right: number): CompareState => ({
    ...state,
    left,
    right,
    row: clamp(state.row, 0, lastRow(languages, left, right)),
  });
  switch (key.name) {
    case "up":
    case "k":
      return moveTo(state.row - 1);
    case "down":
    case "j":
      return moveTo(state.row + 1);
    case "pageup":
      return moveTo(state.row - PAGE_SIZE);
    case "pagedown":
      return moveTo(state.row + PAGE_SIZE);
    case "home":
      return moveTo(0);
    case "end":
      return moveTo(last);
    case "left":
      return selectFiles(wrap(state.left - 1, count), state.right);
    case "right":
      return selectFiles(wrap(state.left + 1, count), state.right);
    case "tab":
      return selectFiles(state.left, wrap(state.right + (key.shift === true ? -1 : 1), count));
    case "p":
      return { ...state, preview: !state.preview };
    case "escape":
    case "backspace":
      return { view: "languages", selected: state.left };
    default:
      return state;
  }
}

/** Scrolls the costs report. Its lines are fixed, so the last line bounds the scroll. */
function reduceCosts(state: CostsState, key: BrowseKey, costs: CostSummary): BrowseState {
  const last = Math.max(0, costLines(costs).length - 1);
  const moveTo = (row: number): CostsState => ({ ...state, row: clamp(row, 0, last) });
  switch (key.name) {
    case "up":
    case "k":
      return moveTo(state.row - 1);
    case "down":
    case "j":
      return moveTo(state.row + 1);
    case "pageup":
      return moveTo(state.row - PAGE_SIZE);
    case "pagedown":
      return moveTo(state.row + PAGE_SIZE);
    case "home":
      return moveTo(0);
    case "end":
      return moveTo(last);
    case "escape":
    case "backspace":
      return { view: "languages", selected: state.selected };
    default:
      return state;
  }
}

/**
 * Draws the current screen as text that fits `size`, coloured with `paint`. Lines are separated by newlines and the
 * last line has none. The comparison's details pane is read through `inspector`, and the language list shows `notice`
 * and the registry `report` above its rows. The costs report is drawn from `costs`.
 */
export function renderScreen(
  state: BrowseState,
  languages: Language[],
  sourceLocale: string,
  size: ScreenSize,
  paint: Paint = plainPaint,
  inspector: Inspector = NO_INSPECTOR,
  notice?: PruneNotice,
  report?: StatsReport,
  status?: string,
  costs: CostSummary = NO_COSTS,
): string {
  if (state.view === "compare") return renderComparison(state, languages, size, paint, inspector);
  if (state.view === "costs") return renderCosts(state, costs, size, paint);
  return renderLanguages(state, languages, sourceLocale, size, paint, notice, report, status);
}

/** The prune notice's line: what `prune` would remove, or why it could not be worked out. */
function pruneLine(notice: PruneNotice | undefined): Segment[] {
  const label: Segment = { role: "title", text: "Prune:" };
  if (notice === undefined) return [];
  if (notice.status === "unavailable") return [label, { role: "missing", text: ` unavailable (${notice.message})` }];
  if (!hasPruneWork(notice)) return [label, { text: " nothing to remove." }];
  const { orphanedEntries, staleKeys, unconfiguredFiles } = notice.summary;
  const parts = [
    orphanedEntries > 0 && `${orphanedEntries} orphaned ${orphanedEntries === 1 ? "entry" : "entries"}`,
    staleKeys > 0 && `${staleKeys} stale ${staleKeys === 1 ? "key" : "keys"}`,
    unconfiguredFiles > 0 && `${unconfiguredFiles} unconfigured locale ${unconfiguredFiles === 1 ? "file" : "files"}`,
  ].filter((part): part is string => typeof part === "string");
  return [label, { text: ` ${parts.join(", ")}.` }];
}

function renderLanguages(
  state: Extract<BrowseState, { view: "languages" | "prune" }>,
  languages: Language[],
  sourceLocale: string,
  size: ScreenSize,
  paint: Paint,
  notice: PruneNotice | undefined,
  report: StatsReport | undefined,
  status: string | undefined,
): string {
  const { selected } = state;
  const lines = languageSegments(languages, sourceLocale, report);
  const { start, end } = windowAround(selected, lines.length, size.height - LANGUAGE_CHROME);
  const body = lines
    .slice(start, end)
    .map((segments, offset) => listRow(start + offset === selected, fit(segments, size.width - 2), paint));
  const footer =
    state.view === "prune"
      ? hints([
          ["y", " prune now"],
          ["any other key", " cancel"],
        ])
      : hints([
          ["↑/↓", " move"],
          ["Enter", " compare"],
          ["x", " prune"],
          ["t", " translate"],
          ["c", " costs"],
          ["q", " quit"],
        ]);
  return [
    screenLine(
      [
        { role: "title", text: "Translation files:" },
        { text: ` ${languages.length} languages, source ` },
        { role: "language", text: sourceLocale },
      ],
      size.width,
      paint,
    ),
    screenLine(pruneLine(notice), size.width, paint),
    screenLine(registrySegments(report), size.width, paint),
    screenLine(componentSegments(report), size.width, paint),
    screenLine(status === undefined ? [] : [{ text: status }], size.width, paint),
    "",
    ...body,
    "",
    screenLine(footer, size.width, paint),
  ].join("\n");
}

/** Column widths of the cost tables: the calls count, then input and output tokens, right-aligned. */
const COST_CALLS_WIDTH = 8;
const COST_TOKENS_WIDTH = 12;

/** The cost as USD, or `unknown` when no call has a price, with the unpriced calls counted when some do. */
function formatCost(totals: CostTotals): string {
  if (totals.calls === totals.unpriced) return "unknown";
  const cost = `$${totals.cost.toFixed(6)}`;
  return totals.unpriced === 0 ? cost : `${cost} (+${totals.unpriced} unpriced)`;
}

/** The totals as labelled lines: calls, tokens in and out, and the cost. */
function totalsLines(totals: CostTotals): Segment[][] {
  return [
    title("Totals"),
    labelled("calls", plain(String(totals.calls))),
    labelled("tokens in", plain(String(totals.inputTokens))),
    labelled("tokens out", plain(String(totals.outputTokens))),
    labelled("cost", plain(formatCost(totals))),
    [],
  ];
}

/** A table with one row per model or month, its heading and a blank line after it. */
function costTable(heading: string, labelHeading: string, rows: CostRow[]): Segment[][] {
  const width = Math.max(labelHeading.length, ...rows.map(({ label }) => label.length));
  const header: Segment[] = [
    { role: "hint", text: labelHeading.padEnd(width) },
    { role: "hint", text: "calls".padStart(COST_CALLS_WIDTH) },
    { role: "hint", text: "tokens in".padStart(COST_TOKENS_WIDTH) },
    { role: "hint", text: "tokens out".padStart(COST_TOKENS_WIDTH) },
    { role: "hint", text: " cost" },
  ];
  const line = ({ label, totals }: CostRow): Segment[] => [
    { text: label.padEnd(width) },
    { text: String(totals.calls).padStart(COST_CALLS_WIDTH) },
    { text: String(totals.inputTokens).padStart(COST_TOKENS_WIDTH) },
    { text: String(totals.outputTokens).padStart(COST_TOKENS_WIDTH) },
    { text: ` ${formatCost(totals)}` },
  ];
  return [title(heading), header, ...rows.map(line), []];
}

/** Every line of the costs report, or a single hint when no call has been recorded. */
function costLines(summary: CostSummary): Segment[][] {
  if (summary.totals.calls === 0) {
    return [[{ role: "hint", text: "No AI calls recorded yet. Enable the costs option to record them." }]];
  }
  return [
    ...totalsLines(summary.totals),
    ...costTable("Models", "model", summary.models),
    ...costTable("Months (UTC)", "month", summary.months),
  ];
}

function renderCosts(state: CostsState, summary: CostSummary, size: ScreenSize, paint: Paint): string {
  const lines = costLines(summary);
  const visible = Math.max(1, size.height - COSTS_CHROME);
  const { start, end } = windowAround(state.row, lines.length, visible);
  const rule = paint("rule", "─".repeat(size.width));
  return [
    screenLine(
      [
        { role: "title", text: "Costs" },
        { role: "hint", text: "  estimated USD" },
      ],
      size.width,
      paint,
    ),
    rule,
    ...lines.slice(start, end).map((segments) => screenLine(segments, size.width, paint)),
    rule,
    screenLine(
      hints([
        ["↑/↓", " scroll"],
        ["PgUp/PgDn", " page"],
        ["Esc", " languages"],
        ["q", " quit"],
      ]),
      size.width,
      paint,
    ),
  ].join("\n");
}

/** The source text of the current row, with a missing source called out. */
function sourceLine(row: ComparisonRow | undefined): Segment[] {
  if (row === undefined) return [];
  return [
    { role: "source", text: "source: " },
    row.source === undefined ? { role: "missing", text: "(not recorded)" } : { role: "source", text: row.source },
  ];
}

/** A label and its value on one line of the details pane. */
const labelled = (label: string, value: Segment[]): Segment[] => [
  { role: "hint", text: label.padEnd(LABEL_WIDTH) },
  ...value,
];

const plain = (text: string): Segment[] => [{ text }];
const title = (text: string): Segment[] => [{ role: "title", text }];

/**
 * Widths of the translation columns and the details pane. The pane is 0 wide, and hidden, when it is switched off or
 * when the terminal is too narrow to fit both translation columns beside it.
 */
function columnLayout(width: number, preview: boolean): { column: number; pane: number } {
  const fallback = { column: Math.max(8, Math.floor((width - GUTTER - SEPARATOR.length) / 2)), pane: 0 };
  if (!preview) return fallback;
  const pane = clamp(Math.floor(width * 0.4), PANE_MIN, PANE_MAX);
  const column = Math.floor((width - GUTTER - 2 * SEPARATOR.length - pane) / 2);
  return column >= MIN_PANE_COLUMN ? { column, pane } : fallback;
}

/**
 * The 1-based line that `offset` falls on, or `undefined` when the offset is not inside `text`. Stored locations are
 * character offsets, so the line is found by counting the line breaks before the offset.
 */
function lineAt(text: string, offset: number): number | undefined {
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length) return undefined;
  return text.slice(0, offset).split("\n").length;
}

/** The lines of the source around `line` (1-based), numbered, with the target line marked. */
function previewLines(text: string | undefined, line: number | undefined, count: number): Segment[][] {
  if (text === undefined) return [[{ role: "missing", text: "(source file cannot be read)" }]];
  if (line === undefined) return [[{ role: "missing", text: "(the file is shorter than the recorded location)" }]];
  const lines = text.split("\n");
  const target = line - 1;
  const { start, end } = windowAround(target, lines.length, count);
  const gutter = String(end).length;
  return lines.slice(start, end).map((content, offset): Segment[] => {
    const current = start + offset === target;
    return [
      current ? { role: "focus", text: CURSOR } : { text: NO_CURSOR },
      { role: "hint", text: String(start + offset + 1).padStart(gutter) },
      { text: " " },
      { role: current ? "focus" : undefined, text: content.replace(/\r$/, "").replaceAll("\t", "  ") },
    ];
  });
}

/** The details pane for the selected row: its registry facts, then the source line its location points at. */
function detailPane(row: ComparisonRow | undefined, inspector: Inspector, height: number): Segment[][] {
  if (row === undefined) return [[{ role: "hint", text: "No message selected." }]];
  const heading = title(row.id);
  const entry = inspector.entry(row.id);
  if (entry === undefined) return [heading, [{ role: "missing", text: "(not in the registry)" }]];

  const { file, start } = parseLocation(entry.location);
  const text = inspector.readSource(file);
  const line = text === undefined ? undefined : lineAt(text, start);
  const details: Segment[][] = [
    heading,
    labelled("component", plain(entry.component)),
    labelled("status", plain(entry.status)),
    labelled("first seen", plain(entry.firstSeen.slice(0, 10))),
    labelled("last seen", plain(entry.lastSeen.slice(0, 10))),
    ...(entry.hint === undefined ? [] : [labelled("hint", plain(entry.hint))]),
    ...(entry.autoPlural === true ? [labelled("plural", plain("automatic"))] : []),
    labelled("file", plain(path.relative(process.cwd(), file))),
    labelled("line", line === undefined ? [{ role: "missing", text: "unknown" }] : plain(String(line))),
  ];
  const room = Math.max(0, height - details.length - 2);
  return [...details, [], title("preview"), ...previewLines(text, line, room)].slice(0, height);
}

function renderComparison(
  state: CompareState,
  languages: Language[],
  size: ScreenSize,
  paint: Paint,
  inspector: Inspector,
): string {
  const left = languages[state.left];
  const right = languages[state.right];
  const rows = comparisonRows(left.file, right.file);
  const total = messageTotal(languages);
  const { column, pane } = columnLayout(size.width, state.preview);
  const columns = (first: Segment[], second: Segment[]): Segment[] => [
    ...fit(first, column),
    { role: "rule", text: SEPARATOR },
    ...fit(second, column),
  ];
  const cell = (value: string | undefined): Segment[] =>
    value === undefined ? [{ role: "missing", text: MISSING }] : [{ text: value }];
  const visible = Math.max(1, size.height - COMPARE_CHROME);
  const { start, end } = windowAround(state.row, rows.length, visible);
  const paneLines = pane === 0 ? [] : detailPane(rows.at(state.row), inspector, visible);
  const paneCell = (line: Segment[]): string =>
    pane === 0 ? "" : paintSegments([{ role: "rule", text: SEPARATOR }, ...fit(line, pane)], paint);
  const rowWidth = size.width - (pane === 0 ? 0 : pane + SEPARATOR.length);
  const rowTexts =
    rows.length === 0
      ? [paintSegments(fit([{ role: "hint", text: "no messages in either file." }], rowWidth), paint)]
      : rows
          .slice(start, end)
          .map((row, offset) => listRow(start + offset === state.row, columns(cell(row.left), cell(row.right)), paint));
  const body = Array.from(
    { length: visible },
    (_, index) => (rowTexts.at(index) ?? "") + paneCell(paneLines.at(index) ?? []),
  );
  const rule = paint("rule", "─".repeat(size.width));
  return [
    listRow(
      false,
      columns(
        [{ role: "left", text: `${left.locale} (${translatedCount(left)}/${total})` }],
        [{ role: "right", text: `${right.locale} (${translatedCount(right)}/${total})` }],
      ),
      paint,
    ) + paneCell(title("Details")),
    rule,
    ...body,
    rule,
    screenLine(sourceLine(rows.at(state.row)), size.width, paint),
    screenLine(
      hints([
        ["←/→", " left file"],
        ["Tab/Shift+Tab", " right file"],
        ["↑/↓", " row"],
        ["PgUp/PgDn", " page"],
        ["Esc", " languages"],
        ["q", " quit"],
        ["p", " toggle preview"],
      ]),
      size.width,
      paint,
    ),
  ].join("\n");
}
