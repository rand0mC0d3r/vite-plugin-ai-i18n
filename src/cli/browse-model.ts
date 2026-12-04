import type { LocaleFile } from "../io/store.js";
import type { Catalog } from "../types.js";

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

/** The screen being shown: the language list, or two languages side by side with the cursor on one row. */
export type BrowseState =
  { view: "languages"; selected: number } | { view: "compare"; left: number; right: number; row: number };

type CompareState = Extract<BrowseState, { view: "compare" }>;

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
/** Lines drawn around the language list: a header, two blank lines and the key hints. */
const LANGUAGE_CHROME = 4;
/** Lines drawn around the comparison rows: column headings, two rules, the source line and the key hints. */
const COMPARE_CHROME = 5;
const MISSING = "(missing)";
const CURSOR = "› ";
const NO_CURSOR = "  ";

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);
const wrap = (value: number, count: number): number => (value + count) % count;
const flatten = (text: string): string => text.replace(/\s*\r?\n\s*/g, " ");

/** Shortens `text` to `width` characters, ending with an ellipsis when it does not fit. */
function truncate(text: string, width: number): string {
  const flat = flatten(text);
  return flat.length <= width ? flat : `${flat.slice(0, Math.max(0, width - 1))}…`;
}

const fit = (text: string, width: number): string => truncate(text, width).padEnd(width);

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

/** One aligned line per language: tag, progress and a marker on the source language. */
export function formatLanguageList(languages: Language[], sourceLocale: string): string[] {
  const total = messageTotal(languages);
  const width = Math.max(...languages.map(({ locale }) => locale.length));
  return languages.map(
    (language) =>
      `${language.locale.padEnd(width)}  ${translatedCount(language)}/${total} translated` +
      (language.locale === sourceLocale ? " (source)" : ""),
  );
}

/**
 * Applies one keypress and returns the next screen, or `null` when the user quits. In the language list, Enter opens
 * the comparison with the source language on the right, or the next language when the selected one is the source. In
 * the comparison, ←/→ change the left language, Tab and Shift+Tab change the right one, and Escape or Backspace go back
 * to the list.
 */
export function reduceKey(
  state: BrowseState,
  key: BrowseKey,
  languages: Language[],
  sourceLocale: string,
): BrowseState | null {
  if (key.name === "q" || (key.ctrl === true && key.name === "c")) return null;
  return state.view === "languages"
    ? reduceLanguages(state.selected, key, languages, sourceLocale)
    : reduceComparison(state, key, languages);
}

function reduceLanguages(selected: number, key: BrowseKey, languages: Language[], sourceLocale: string): BrowseState {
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
      return openComparison(selected, languages, sourceLocale);
    default:
      return { view: "languages", selected };
  }
}

function openComparison(selected: number, languages: Language[], sourceLocale: string): CompareState {
  const source = languages.findIndex(({ locale }) => locale === sourceLocale);
  const right = source !== -1 && source !== selected ? source : wrap(selected + 1, languages.length);
  return { view: "compare", left: selected, right, row: 0 };
}

function lastRow(languages: Language[], left: number, right: number): number {
  return Math.max(0, comparisonRows(languages[left].file, languages[right].file).length - 1);
}

function reduceComparison(state: CompareState, key: BrowseKey, languages: Language[]): BrowseState {
  const count = languages.length;
  const last = lastRow(languages, state.left, state.right);
  const moveTo = (row: number): CompareState => ({ ...state, row: clamp(row, 0, last) });
  const selectFiles = (left: number, right: number): CompareState => ({
    view: "compare",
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
    case "escape":
    case "backspace":
      return { view: "languages", selected: state.left };
    default:
      return state;
  }
}

/** Draws the current screen as text that fits `size`. Lines are separated by newlines and the last line has none. */
export function renderScreen(
  state: BrowseState,
  languages: Language[],
  sourceLocale: string,
  size: ScreenSize,
): string {
  return state.view === "languages"
    ? renderLanguages(state.selected, languages, sourceLocale, size)
    : renderComparison(state, languages, size);
}

function renderLanguages(selected: number, languages: Language[], sourceLocale: string, size: ScreenSize): string {
  const lines = formatLanguageList(languages, sourceLocale);
  const { start, end } = windowAround(selected, lines.length, size.height - LANGUAGE_CHROME);
  const body = lines
    .slice(start, end)
    .map((line, offset) => (start + offset === selected ? CURSOR : NO_CURSOR) + truncate(line, size.width - 2));
  return [
    truncate(`Translation files: ${languages.length} languages, source ${sourceLocale}`, size.width),
    "",
    ...body,
    "",
    truncate("↑/↓ move · Enter compare · q quit", size.width),
  ].join("\n");
}

function renderComparison(state: CompareState, languages: Language[], size: ScreenSize): string {
  const left = languages[state.left];
  const right = languages[state.right];
  const rows = comparisonRows(left.file, right.file);
  const total = messageTotal(languages);
  const columnWidth = Math.max(8, Math.floor((size.width - 5) / 2));
  const line = (cursor: string, first: string, second: string): string =>
    `${cursor}${fit(first, columnWidth)} │ ${fit(second, columnWidth)}`;
  const { start, end } = windowAround(state.row, rows.length, size.height - COMPARE_CHROME);
  const body =
    rows.length === 0
      ? ["no messages in either file."]
      : rows
          .slice(start, end)
          .map((row, offset) =>
            line(start + offset === state.row ? CURSOR : NO_CURSOR, row.left ?? MISSING, row.right ?? MISSING),
          );
  const current = rows.at(state.row);
  const rule = "─".repeat(size.width);
  return [
    line(
      NO_CURSOR,
      `${left.locale} (${translatedCount(left)}/${total})`,
      `${right.locale} (${translatedCount(right)}/${total})`,
    ),
    rule,
    ...body,
    rule,
    truncate(current === undefined ? "" : `source: ${current.source ?? "(not recorded)"}`, size.width),
    truncate(
      "←/→ left file · Tab/Shift+Tab right file · ↑/↓ row · PgUp/PgDn page · Esc languages · q quit",
      size.width,
    ),
  ].join("\n");
}
