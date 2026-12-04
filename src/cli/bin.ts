#!/usr/bin/env node

import { runCli } from "./run.js";

// eslint-disable-next-line bun/no-side-effects-on-import -- CLI entry point, runs when the bin is executed
process.exitCode = await runCli(process.argv.slice(2));
