# Performance diary

Lessons from performance work on the plugin: what helped, what regressed, and what to check first. Read this before changing caches, the registry, extraction, the transform hook, or the benchmark setup.

Standing rules still apply: `bun run check` must be green and `src/**` coverage must stay at or above 95% on all four metrics.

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
- Escaped specifiers such as `"virtual:autoi18\x6e"` bypass the plugin-free pre-check. Rare, but a miss.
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
