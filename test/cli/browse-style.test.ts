import { describe, expect, it } from "vitest";

import { colorEnabled, createPaint, plainPaint } from "../../src/cli/browse-style.js";

describe("createPaint", () => {
  it("returns the text unchanged when colour is off", () => {
    expect(createPaint(false)("title", "Hello")).toBe("Hello");
    expect(plainPaint("missing", "Hello")).toBe("Hello");
  });

  it("wraps text in the role's codes, and a nested role leaves the outer attribute on", () => {
    const paint = createPaint(true);
    expect(paint("complete", "ok")).toBe("\x1b[32mok\x1b[39m");
    expect(paint("selected", paint("missing", "x"))).toBe("\x1b[7m\x1b[3;31mx\x1b[23;39m\x1b[27m");
  });
});

describe("colorEnabled", () => {
  it("is on only for a terminal, unless NO_COLOR is set or TERM is dumb", () => {
    expect(colorEnabled(true, {})).toBe(true);
    expect(colorEnabled(false, {})).toBe(false);
    expect(colorEnabled(undefined, {})).toBe(false);
    expect(colorEnabled(true, { NO_COLOR: "1" })).toBe(false);
    expect(colorEnabled(true, { NO_COLOR: "" })).toBe(true);
    expect(colorEnabled(true, { TERM: "dumb" })).toBe(false);
  });
});
