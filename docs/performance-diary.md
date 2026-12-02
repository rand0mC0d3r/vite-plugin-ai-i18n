# Performance diary

Lessons from performance work on the plugin: what helped, what regressed, and what to check first. Read this before changing caches, the registry, extraction, the transform hook, or the benchmark setup.

Standing rules still apply: `bun run check` must be green and `src/**` coverage must stay at or above 95% on all four metrics.

## 2026-12-02: measure first, then change

**What worked**

- Writing a scratch benchmark before changing code. It found the real costs: formatter cache thrash above 500 messages, plugin-free files parsed in full, `reconcile` at 5,000 messages, and the `structuredClone` of the registry.
- Changing one thing at a time, then rerunning the benchmark. The formatter LRU, the plural template memo, the plugin-free pre-check, the build source-map skip, and the empty-module `null` return each showed a measurable gain.
- Benchmarking a baseline from a `git archive` copy of HEAD, with `node_modules` symlinked. The working tree stays untouched and both runs use the same script.

**What did not work**

- **`Intl.Collator().compare` as a `localeCompare` replacement.** About 2x slower in both Bun and Node. `reconcile` went from about 5 ms to about 10 ms at 5,000 messages. Reverted. Keep `localeCompare` in the registry sorts ([registry.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/identity/registry.ts) around lines 99–101) unless new evidence says otherwise.
- **Skipping `reconcile` on dev saves.** Not done. `reconcile` sets `lastSeen = now` on every active entry ([registry.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/identity/registry.ts) line 120), and orphan pruning reads that value ([registry.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/identity/registry.ts) around lines 156–163). Skipping it moves pruning earlier, so it is a behaviour change, not a free win.
- **Reading new config in a hook without updating the test harness.** The `start` helper in [plugin.test.ts](/home/bogdan/git/vite-plugin-ai-i18n/test/plugin.test.ts) (line 89) must pass `build` to `configResolved`, because the transform reads `config.build.sourcemap` ([index.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/index.ts) line 149). Without it, four tests fail with a TypeError. When a hook reads new config, update the harness in the same change.

**Measurement pitfalls**

- Bun microbenchmarks vary by roughly 20–30% between runs. Rerun both trees before calling anything a regression or a win. The collator regression only held up across repeated runs.
- A baseline copy from HEAD has no `withMap` parameter on `transformSource`, so the "source map off" case cannot be compared against it. Say so in any report.
- A benchmark that calls `transformSource` directly does not cover the `transform` hook's early `null` return for plugin-free modules. Its gain is not in the numbers.

**Open trade-offs (ask before deciding)**

- Formatter `CACHE_LIMIT` is 500 ([format.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/runtime/format.ts) line 35), shared by the formatter and plural caches. Cycling more than 500 distinct messages thrashes: about 26 µs per call versus about 2 µs when it fits. Raising the limit costs memory.
- Escaped specifiers such as `"virtual:autoi18\x6e"` bypass the plugin-free pre-check. Rare, but a miss.
- A syntax error in a file that does not import the runtime now surfaces at transform time instead of at `buildStart`.

**Results at the time of writing**

- `bun run check`: 307/307 tests passed. Coverage: statements 98.27%, branches 95.53%, functions 96.41%, lines 99.4%.
- Benchmark medians (Bun, baseline HEAD `b5a689e` vs. the working tree): `formatMessage` with churn about 17 µs to 5 µs; `formatAutoPluralMessage` about 2.7 µs to 1.6 µs; `extractMessages` on 1,000 plugin-free files about 65 ms to 0.07 ms; `reconcile` at 5,000 messages about 5 ms to 4 ms; `translateLocale` with 5,000 cached messages about 2.1 ms to 1.7 ms; `transformSource` with the source map off about 4.4 µs (source map on about 16 µs, about 3.7 KB of JSON per 40-line module).
