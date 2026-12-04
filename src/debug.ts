/** Prints a timestamped line for `debug: true` output. */
export const debugLog = (message: string): void =>
  console.log(`[vite-plugin-ai-auto-i18n debug] ${new Date().toISOString()} ${message}`);
