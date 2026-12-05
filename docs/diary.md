# Development diary

Lessons from feature work on the plugin: what to remember, which checks caught real problems, and what still needs attention. For performance work, see [performance-diary.md](/home/bogdan/git/vite-plugin-ai-i18n/docs/performance-diary.md).

Keep this diary updated as you work. Add a dated entry for each new lesson, and do not store these notes in the memory service, which is unavailable for this repository.

## 2026-12-05: Costs view in browse

`c` in the language list opens a read-only view of the `costs` object: totals, a table per model and a table per month. The aggregation is the pure `summarizeCosts` in [browse-costs.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/cli/browse-costs.ts). `browse()` loads the registry once through `readRegistryView`, which returns the inspector and the costs together.

**What to remember**

- Months are taken from `at.slice(0, 7)`, which is UTC because the stored timestamp is an ISO UTC string. Changing the timezone means parsing the date, not slicing it.
- `formatCost` returns `unknown` when every call is unpriced, and `$X (+N unpriced)` when only some are. Unpriced calls still count toward calls and tokens, so the totals stay honest.
- `reduceKey` gained a trailing `costs` parameter with a default of `NO_COSTS`. Tests that call it positionally still work. `renderScreen` takes ten positional arguments, so pass new data through the same object rather than adding more.
- The `costs` object has no pruning, unlike `entries`, so the view and the file grow without bound. A retention window would need a decision from the user.
- When you splice a test file, check `git diff` afterwards. A splice dropped an `it(` header and turned `writeFile(...)` arguments into `writeFile();`, and only the diff showed it.

## 2026-12-05: Key hints in the browser comparison

The comparison's bottom bar is one line, cut to the terminal width by `screenLine`. At 80 columns it already hides the end of the bar (`q quit`), so a hint added at the end is only visible from about 111 columns. Put a new hint earlier if it must show on narrow terminals, but that hides the hints before it. Wrapping the bar onto two lines would need `COMPARE_CHROME` to change as well.

## 2026-12-05: Start-up prune summary and `x` prune in browse

`browse` runs the prune evaluation in parallel with the inspector read and shows the result above the language list. `x` opens a confirmation view, `y` runs the prune and reloads the data, and any other key cancels. The shared logic is `planPrune` in [prune.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/cli/prune.ts), which writes nothing. `prune()` applies the same plan, so the preview and the action always agree.

**What to remember**

- The notice line is cut to 80 columns by `renderScreen`. A trailing "Press x to prune." was clipped, so the hint lives in the footer instead. Keep new notice text short.
- With `exactOptionalPropertyTypes`, `notice?: PruneNotice` does not accept `undefined` from `browse()`. Declare it as `notice: PruneNotice | undefined` in the data type.
- A registry fixture must mark every ID still in use as `active`. Otherwise those IDs count as stale and the test expects the wrong summary.
- `planPrune` loads the config only when a registry exists. With no config, the prune notice is "unavailable", so the start-up screen still opens.
- Locale files listed by prune include the legacy `*.sources.json` sidecars, which `sync.ts` also deletes. Keep this behaviour so the two stay in step.

**What still needs deciding**

- `x` works in the language list only. It does not work in the comparison view, and the notice is not shown there either.

`vite-i18n` with no command, or with options only (for example `--source-locale de`), runs `browse`. `help`, `--help` and `-h` still print usage, and unknown named commands still fail. The default is decided in `runCli` in [run.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/cli/run.ts), where an argument list that is empty or starts with `-` means the implicit command.

**What to remember**

- Without a terminal, a bare `vite-i18n` now exits 1 with "browse needs an interactive terminal" instead of printing usage. Scripts and CI must pass `help` or `browse --list`.
- A test that runs `browse` with no `--root` reads `process.cwd()`. Stub `process.cwd` to the temporary project root, or the test looks in the repository and finds no catalogue.

## 2026-12-05: `costs` option for logging translation usage

Added `costs: boolean` (default `false`). When `true`, each AI request that produced translations logs one line with the time, locale pair, message IDs, provider and model, input and output tokens, and estimated USD cost. The feature is in [costs.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/costs.ts), with usage reported through the optional `onUsage` callback in [translate.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/core/translate.ts).

**What to remember**

- A new option has to be added in four places: `optionsSchema` in [schemas.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/schemas.ts), the `AutoI18nOptions` type in [options.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/options.ts), the README options table, and the `llms.txt` options table. The schema rejects unknown keys, so a type-only addition fails validation at startup.
- The project uses `exactOptionalPropertyTypes`. Pass optional callbacks with a conditional spread (`...(onUsage === undefined ? {} : { onUsage })`) rather than assigning `undefined`.
- Lint flags a `let` that a closure sets. TypeScript narrows it to the initial literal, so a later `!reported` check looks always true. Use a mutable object such as `usage = { reported: false }` instead.
- With a literal price table, lint flags `?.` and `=== undefined` as unnecessary. Type the table as `Partial<Record<...>>` so missing models are allowed.
- Lint warnings in test files came from an `any`-typed spy. Create the spy inside each test.
- `bun fmt` widens a whole markdown table when one new cell is longer than the others. Keep new rows short, or the diff covers the entire table.

**What still needs attention**

- Prices in the built-in table come from the Anthropic and OpenAI pricing pages as checked on this date. Check them again before relying on the figures. Gemini has no price, so its cost is reported as unknown.
- A billed request that fails to parse is not logged, because `onUsage` runs only after a successful parse. Retries are not logged separately.
- Gemini's `candidatesTokenCount` may exclude thinking tokens. This has not been verified.
- `test/engine.test.ts` "returns ambiguous sources and pruned orphans from the registry reconciliation" failed once in a parallel coverage run and passed on every later run. Its `orphanRetentionMinutes: 0` pruning depends on timing. The root cause is unknown, and the test was not changed. Fake timers would make it deterministic if it fails again.

## 2026-12-06: Stats folded into `browse --list`

The `stats` subcommand is gone. Its figures are now in the language list: when a registry exists, the list shows the registry totals, the components, and each translated language's coverage with its missing, outdated and orphaned counts. `browse --list --json` prints the full `StatsReport`, which replaces `stats --json`. The text formatter `formatStatsReport` and the `--verbose` flag were removed. The programmatic `stats()` export stays. The stats are formatted in [browse-model.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/cli/browse-model.ts), and [run.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/cli/run.ts) prints them for `--list`.

**What to remember**

- `browse` runs `stats()` on start beside the prune check, so `readBrowserData` and `browse()` both load the report. The list then shows the registry rows above the languages, and `LANGUAGE_CHROME` counts those rows.
- The per-language progress uses the registry denominator (active entries) when a report exists, and the distinct message IDs otherwise. Without this switch a new locale showed `0/0` next to `0.0%`.
- `formatLanguageList` drops empty header lines, so a registry without components has no double blank line.
- `--json` is only valid with `--list`. Without `--list` it is ignored, so pass both to get JSON.
- A registry can be missing while the catalogue exists. Then `stats` reports `registryFound: false`, and `--list --json` prints the "nothing to report" message rather than JSON.

## 2026-12-05: On-demand translate from the language list

`translate()` in [translate.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/cli/translate.ts) translates every missing or stale message in every locale, through the same `Syncer.runSync` path a build uses. The browser runs it when `t` is pressed in the language list. It returns the locales whose catalogue text changed and the warnings the build would log. Nothing is printed, so it does not disturb the terminal view.

**What to remember**

- `runSync`'s return value compares against in-memory state. A fresh `Syncer` has none, so every locale looks changed. `translate()` therefore compares the catalogue files on disk before and after. Use the same approach anywhere a new `Syncer` is created for a one-off run.
- The warning reporter collects `warn` and `error` and drops `info`. A failed batch is a warning, from `PartialTranslationError` or a catch in [translate.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/core/translate.ts). A failed locale throws after the other locales are written.
- A corrupt catalogue is moved aside by `readJsonFile` in [files.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/io/files.ts) with `pluginMessage`, which logs to the console. It is not a `Reporter` warning, so it does not appear in `warnings`.
- `browse` ignores every key while a translation runs, including `q` and Ctrl+C. The run cannot be cancelled.
- Info-level messages are dropped, so the status can say "up to date" while messages remain untranslated when no provider is configured.

**What still needs attention**

- Add cancellation if long runs become a problem. Right now the only way out is to wait or kill the process.

## 2026-12-05: Storing AI call costs in the registry

Each AI call's cost used to be logged only. `registry.json` now has a `costs` object next to `entries`, keyed by a `call_` ID. A record holds the same fields the console line prints: time, locale pair, provider, model, message IDs, tokens and the estimated USD `cost`, taken from `estimateCost` in [costs.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/costs.ts). No migration is needed, because the old cost logic was never used.

**What to remember**

- Recording is gated by the `costs` option. Without it, `costs` stays `{}` and `registry.json` changes only as before. This was a deliberate choice, so the file does not grow for users who did not ask for cost data.
- `translateLocale` in [translate.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/core/translate.ts) collects the `UsageReport`s into `calls`. `buildCatalogs` in [engine.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/core/engine.ts) turns them into records with `recordCost` in [registry.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/identity/registry.ts). Calls from a locale that fails outright are not recorded, because the provider reported no usage for them.
- Calls from providers that do not report token counts, such as Gemini, are logged but not stored. `translateLocale` does not know the provider or model at that point, so it cannot build a record. Fixing this needs the usage report to carry the provider and model through the whole path.
- `costs` grows without bound. Nothing prunes it, unlike `orphanRetentionMinutes` for `entries`. Add a retention rule before this is enabled on large projects.
- Test edits can leave duplicate or missing lines. After editing several fixtures or describe blocks, re-grep the file and check that each `describe` header is still present. A missing header caused a parse error during this change.
