/** What a piece of screen text means, so that the same meaning always gets the same colour. */
export type Role =
  | "title"
  | "language"
  | "left"
  | "right"
  | "source"
  | "complete"
  | "partial"
  | "empty"
  | "missing"
  | "cursor"
  | "selected"
  | "key"
  | "hint"
  | "rule"
  | "focus";

/** Wraps `text` in the colour for `role`. */
export type Paint = (role: Role, text: string) => string;

/**
 * SGR codes that switch each role on and off. Every off code undoes only its own attribute, so a role can sit inside
 * another one, such as a missing translation inside the inverted selected row.
 */
const SGR: Record<Role, readonly [on: string, off: string]> = {
  title: ["1;4", "22;24"],
  language: ["1", "22"],
  left: ["1;36", "22;39"],
  right: ["1;35", "22;39"],
  source: ["34", "39"],
  complete: ["32", "39"],
  partial: ["33", "39"],
  empty: ["31", "39"],
  missing: ["3;31", "23;39"],
  cursor: ["1;36", "22;39"],
  selected: ["7", "27"],
  key: ["1", "22"],
  hint: ["2", "22"],
  rule: ["2", "22"],
  focus: ["1;33", "22;39"],
};

/** Returns the text unchanged. Used when colour is off, and to measure the visible width of styled text. */
export const plainPaint: Paint = (_role, text) => text;

/** A paint that colours text with ANSI codes when `enabled`, and the plain paint otherwise. */
export function createPaint(enabled: boolean): Paint {
  if (!enabled) return plainPaint;
  return (role, text) => {
    const [on, off] = SGR[role];
    return `\x1b[${on}m${text}\x1b[${off}m`;
  };
}

/**
 * Whether to colour output: only for an interactive terminal, and not when `NO_COLOR` is set to a non-empty value
 * (https://no-color.org) or `TERM` is `dumb`.
 */
export function colorEnabled(isTTY: boolean | undefined, env: Record<string, string | undefined>): boolean {
  const noColor = env["NO_COLOR"];
  return isTTY === true && (noColor === undefined || noColor === "") && env["TERM"] !== "dumb";
}
