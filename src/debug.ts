import { PLUGIN_PREFIX } from "./messages.js";

/** Prints a timestamped line for `debug: true` output. */
export const debugLog = (message: string): void =>
  console.log(`[${PLUGIN_PREFIX} debug] ${new Date().toISOString()} ${message}`);
