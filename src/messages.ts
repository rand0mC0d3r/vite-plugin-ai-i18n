/** Prefix on every message this plugin logs or throws, so its output is easy to pick out. */
export const PLUGIN_PREFIX = "vite-plugin-ai-auto-i18n";

/** Adds the plugin prefix to a log, warning or info message. */
export function pluginMessage(message: string): string {
  return `${PLUGIN_PREFIX}: ${message}`;
}

/** Creates an `Error` whose message carries the plugin prefix. Use it as `throw pluginError("...")`. */
export function pluginError(message: string): Error {
  return new Error(pluginMessage(message));
}
