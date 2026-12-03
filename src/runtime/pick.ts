/**
 * Picks the translated option that matches the value of a single variable, for example the result of a `t()` call per
 * status. Falls back to `fallback`, then to "Unknown".
 */
export function tpick(
  variable: Record<string, string | number>,
  options: Record<string, string>,
  fallback = "other",
): string {
  const [key] = Object.keys(variable);
  const value = String(variable[key] ?? "");

  // Object.hasOwn keeps inherited names such as `toString` from matching.
  if (Object.hasOwn(options, value)) return options[value];
  return Object.hasOwn(options, fallback) ? options[fallback] : "Unknown";
}
