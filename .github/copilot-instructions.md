# Copilot instructions

## Checks

Always run `bun run check` before finishing any change, and keep it at 0 errors with all tests green.

- `bun run check` runs typecheck, format, lint and the test suite with coverage (`scripts/check.mjs`).
- Fix every failure it reports, including formatting and lint errors, before you report the work as done. Do not disable rules, add ignore comments, or skip tests to get past them.
- If a failure is in code you did not change, still fix it, because the goal is 0 errors.
- Report the result of the check in your summary to the user.

## Performance work

Before changing caches, the registry, extraction, the transform hook or the benchmark setup, read [docs/performance-diary.md](/home/bogdan/git/vite-plugin-ai-i18n/docs/performance-diary.md). It records what worked, what regressed (for example, `Intl.Collator` in registry sorts), and the measurement pitfalls. Add a dated entry there when you learn something new.

## Development diary

Keep lessons from feature work in [docs/diary.md](/home/bogdan/git/vite-plugin-ai-i18n/docs/diary.md). Read it before adding options, changing types, or touching lint-sensitive code, and add a dated entry when you learn something new. Use this file instead of the memory store for these notes, because the memory service is not available for this repository.

## Test coverage

Keep statements, branches, functions and lines coverage of `src/**` at or above 95%, and keep it up to date.

- Measure with `bun run test:coverage`, which runs vitest with v8 coverage over `src/**`.
- Before finishing any change to `src/`, or to tests that affect coverage, run the command and confirm all four metrics are at least 95%.
- If any metric is below 95%, write the missing unit tests yourself, without waiting to be asked. Start with the uncovered lines and branches in the coverage report, then re-run the command until every metric passes.
- Add focused tests in the matching `test/` file (mirror the `src/` path) for new or changed behaviour, and for any uncovered code you find. Write each case once and cover edge cases, such as error paths and empty inputs.
- Do not write tests that only restate the implementation, check constants, or exercise language behaviour, since they inflate coverage without testing anything.
- When you change or move code under `src/`, audit the tests that cover it. Remove tests that are irrelevant now, such as tests for deleted or renamed code, and fix tests that no longer make sense, such as assertions tied to old file layouts, old names, or behaviour that has changed. Update them to test the current behaviour, or delete them if they only restate the implementation.
- Do not keep a test just to hold up coverage. If removing a test drops coverage below 95%, replace it with a test that checks real behaviour.
- Do not lower the threshold or exclude files from coverage to pass.
- Report the final four metrics in your summary to the user, plus any tests you removed or changed and why.
