# Performance diary

Lessons from performance work on the plugin: what helped, what regressed, and what to check first. Read this before changing caches, the registry, extraction, the transform hook, or the benchmark setup.

Standing rules still apply: `bun run check` must be green and `src/**` coverage must stay at or above 95% on all four metrics.

## 2026-12-05: hand-rolled validator in place of arktype

Replaced the `arktype` runtime dependency with [validator.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/validator.ts). The schemas in [schemas.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/schemas.ts) use it for registry entries, locale files, provider replies and options.

**What worked**

- Passing a relative issues array and prefixing keys only on failure. Successful checks no longer build a `[...path, key]` array for every field. Registry load of 5,000 entries went from about 3.0 ms to 1.5 ms (p50).
- Hoisting `Object.entries(shape)` and the known-key set out of the `object` check closure. This took the first version from about 4.8 ms to about 3.0 ms.

**What to know**

- arktype is still faster on the same 5,000-entry registry load: about 0.38 ms against 1.5 ms (p50). That is roughly 4x. The gap is accepted, since registry loads are not on a hot path, but check this number before adding per-field work to `object`.
- Measured with a scratch benchmark outside the repo, not a file in the repo. Numbers are from one machine and are approximate.

## 2026-12-03: small wins, and a cache-shape regression that was reverted

**What worked**

- Hoisting the import-offset directive regex out of `importInsertionOffset` ([transform.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/compiler/transform.ts) lines 16–17). It is safe because the sticky `lastIndex` is set before each loop and the loop ends at `null`, which resets it. The `transformSource` no-map scenario fell from 8.5 ms to 6.2 ms wall and from 17.6 ms to 12.1 ms CPU.
- Computing each sort key once in `reconcile` ([registry.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/identity/registry.ts) `sortByKey`). It keeps `localeCompare` and the same order. The gain is within noise on its own (save p50 43.1 ms → 41.8 ms).

**What did not work**

- **Caching resolved messages in the extraction cache instead of drafts plus a second copy.** Removing `fileMessages` in favour of `extractions` saved no time and raised the cold live heap from about 2.1 MB to about 6.5 MB, in 3 of 3 runs. Transform needs resolved IDs from the cache, so storing drafts is not an option. Reverted. Check the cold live heap before changing what the cache holds.
- **Measuring heap with the wrong metric.** `heapStats().heapSize` after `Bun.gc(true)` and the `objectCount` disagreed on the same change. Use the same read before and after in one process, and repeat runs before trusting a delta.
- **Dropping `sourcesContent` from build maps** (`includeContent: false`): about 31% smaller maps, no measurable time change. Applied in [transform.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/compiler/transform.ts). Vite fills `sourcesContent` for the app's own files from disk, so production maps still embed them.
- **`hires: "boundary"`**: about 10% smaller maps, no measurable time change, and coarser mappings. Not applied.
- **Walking AST nodes with a per-type key cache** instead of `Object.keys` per node ([ast.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/compiler/ast.ts) `walk`): 0.5% to 9% across repeated runs, which is within noise. Not applied.
- **`sideEffects` in `package.json`**: the runtime entry bundles to 1,075 bytes (605 gzip) with or without it. Kept, limited to `./dist/cli/bin.js`, because that entry point calls `runCli` at top level. The other `dist/cli/*.js` files are side-effect free. Checked in a packed consumer app on Vite 8.4.1: production bundles and the dev pre-bundle of `vite-plugin-ai-auto-i18n` are byte-identical with and without the field, and `tpick` runs from the pre-bundle. It is correct but not a size win.
- **Skipping the registry write when nothing changed** is not safe. `reconcile` sets `lastSeen = now` on every active entry, so the registry bytes differ on almost every sync. Comparing against the cached object does not help either, because `StampCache.read` returns the same object reference that `reconcile` mutates.

**Results at the time of writing**

- Workload: 200 files, 5,000 messages (4,000 unique), 4 locales. Medians of 5 runs per scenario, baseline is `HEAD` in a `git archive` copy with `node_modules` symlinked.

| Scenario                  | Wall (baseline → current)                     | CPU (baseline → current)  | Live heap (baseline → current) |
| ------------------------- | --------------------------------------------- | ------------------------- | ------------------------------ |
| Cold `buildStart`         | 138 ms → 134 ms                               | 264 ms → 268 ms           | 2.10 MB → 2.07 MB              |
| Warm `buildStart`         | 114 ms → 112 ms                               | 214 ms → 205 ms           | 3.57 MB → 3.75 MB              |
| `transformSource`, no map | 8.5 ms → 6.2 ms                               | 17.6 ms → 12.1 ms         | 7.64 MB → 7.68 MB              |
| `transformSource`, map    | 23.1 ms → 21.9 ms                             | 44.1 ms → 39.5 ms         | 7.85 MB → 7.87 MB              |
| `transformSource`, serve  | 23.2 ms → 21.7 ms                             | 44.3 ms → 42.2 ms         | 7.85 MB → 7.86 MB              |
| Save, mean / p50 / p95    | 44.3 / 43.1 / 56.4 ms → 42.5 / 41.8 / 52.0 ms | 1,836 ms → 1,858 ms total | 8.02 MB → 8.05 MB              |

- Peak RSS is unchanged within noise (112 MB cold, 191–193 MB save).
- Most of the transform gain is from the directive regex hoist. The other scenarios moved by less than run-to-run noise.

## 2026-12-02: measure first, then change

**What worked**

- Writing a scratch benchmark before changing code. It found the real costs: formatter cache thrash above 500 messages, plugin-free files parsed in full, `reconcile` at 5,000 messages, and the `structuredClone` of the registry.
- Changing one thing at a time, then rerunning the benchmark. The formatter LRU, the plural template memo, the plugin-free pre-check, the build source-map skip, and the empty-module `null` return each showed a measurable gain.
- Benchmarking a baseline from a `git archive` copy of the pre-change commit `b5a689e`, with `node_modules` symlinked. The working tree stays untouched and both runs use the same script.
- Running one scenario per process and reporting wall time, CPU time, peak heap, retained heap after `Bun.gc(true)`, and RSS. Peak-heap sampling is noisy below about 5 MB, so repeat runs before trusting a memory delta.

**What did not work**

- **`Intl.Collator().compare` as a `localeCompare` replacement.** About 2x slower in both Bun and Node. `reconcile` went from about 5 ms to about 10 ms at 5,000 messages. Reverted. Keep `localeCompare` in the registry sorts ([registry.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/identity/registry.ts) around lines 99–101) unless new evidence says otherwise.
- **Skipping `reconcile` on dev saves.** Not done. `reconcile` sets `lastSeen = now` on every active entry ([registry.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/identity/registry.ts) line 120), and orphan pruning reads that value ([registry.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/identity/registry.ts) around lines 156–163). Skipping it moves pruning earlier, so it is a behaviour change, not a free win.
- **Dropping the object copies in `translateLocale`.** Reverted. Mutating `previous` in place gave no measurable CPU gain (about 2.4 ms both ways), retained about 190 KB more heap, and changed the engine's state. The engine passes `previous` straight from its state map ([engine.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/core/engine.ts) around line 84). A provider error midway would leave the previous catalog partly deleted. Keep the copies.
- **Claiming a formatter win without a matching workload.** The earlier "14x" result was measured on a pattern the benchmark no longer reproduces. A cyclic set of 600 keys misses on every call under both the old FIFO eviction and the new LRU, so the two trees ran at the same speed (about 18 ms per 20 cycles). The LRU only helps when a stable hot set under 500 keys is reused while fresh messages arrive (see the results below).
- **Reading new config in a hook without updating the test harness.** The `start` helper in [plugin.test.ts](/home/bogdan/git/vite-plugin-ai-i18n/test/plugin.test.ts) (line 89) must pass `build` to `configResolved`, because the transform reads `config.build.sourcemap` ([index.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/index.ts) line 149). Without it, four tests fail with a TypeError. When a hook reads new config, update the harness in the same change.

**Measurement pitfalls**

- Bun microbenchmarks vary by roughly 20–30% between runs. Rerun both trees before calling anything a regression or a win. The collator regression only held up across repeated runs.
- A baseline copy from HEAD has no `withMap` parameter on `transformSource`, so the "source map off" case cannot be compared against it. Say so in any report.
- A benchmark that calls `transformSource` directly does not cover the `transform` hook's early `null` return for plugin-free modules. Its gain is not in the numbers.

**Open trade-offs (ask before deciding)**

- Formatter `CACHE_LIMIT` is 500 ([format.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/runtime/format.ts) line 35), shared by the formatter and plural caches. A working set above 500 keys that is cycled in full still misses on every call, under LRU or FIFO. Raising the limit costs memory.
- Escaped specifiers such as `"virtual:vite-plugin-ai-auto-i18\x6e"` bypass the plugin-free pre-check. Rare, but a miss.
- A syntax error in a file that does not import the runtime now surfaces at transform time instead of at `buildStart`.

**Results at the time of writing**

- `bun run check`: 307/307 tests passed. Coverage: statements 98.27%, branches 95.53%, functions 96.41%, lines 99.4%.
- Memory and CPU matrix, two runs each, baseline `b5a689e` vs. the working tree. Wall and CPU are per call or per run, as printed by the bench:

| Scenario                                                         | Wall (baseline → current) | CPU (baseline → current)         | Peak heap (baseline → current) |
| ---------------------------------------------------------------- | ------------------------- | -------------------------------- | ------------------------------ |
| Plugin-free extract, 1,000 files                                 | 254 ms → 0.15 ms          | 293 ms → 0.17 ms                 | 3.7 MB → 0 MB                  |
| Runtime extract, 1,000 files                                     | 236 ms → 244 ms (noise)   | 255 ms → 269 ms (noise)          | about 5 MB both                |
| `transformSource`, source map off, 200 calls                     | 14.6 ms → 5.2 ms          | 19.1 ms → 8.0 ms                 | 6.0 MB → 1.1 MB                |
| `transformSource`, source map on, 200 calls                      | 15.6 ms → 14.5 ms         | 20.7 ms → 19.0 ms (within noise) | about 6 MB both                |
| Formatter, 1 stable hot set of 400 + 100 fresh per cycle         | 2.1 ms → 1.05 ms          | 4.9 ms → 2.7 ms                  | 4.8 MB → 6.1 MB (noisy)        |
| Formatter, cyclic 600 keys, 20 cycles                            | 3.1 ms → 3.1 ms           | 7.3 ms → 7.6 ms                  | no change                      |
| Formatter, cyclic 600 plural keys, 20 cycles                     | 18 ms → 18.5 ms           | 27 ms → 27 ms                    | no change                      |
| `reconcile`, 5,000 messages                                      | 11.6 ms → 12.2 ms (noise) | 22.0 ms → 22.9 ms (noise)        | noisy, 0.2–6 MB                |
| `translateLocale`, 5,000 cached (current with the copy restored) | 2.4 ms → 2.7 ms (noise)   | 3.3 ms → 3.6 ms (noise)          | 1.7 MB both                    |

- Earlier single-process numbers were also in this run: `reconcile` at 5,000 messages about 5 ms to 4 ms. The matrix shows no change, so the earlier number is within run-to-run noise.
- The `transformSource` source-map-off win depends on the new `withMap` parameter, which `b5a689e` lacks, so only the current tree has that path. The plugin's `transform` hook turns the map off unless serving or `build.sourcemap` is set ([index.ts](/home/bogdan/git/vite-plugin-ai-i18n/src/index.ts) lines 148–149).
- About 3.7 KB of source-map JSON per 40-line module when the map is on.
