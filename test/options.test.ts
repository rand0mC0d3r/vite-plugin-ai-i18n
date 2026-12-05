import { describe, expect, it } from "vitest";

import { validateOptions } from "../src/options.js";

describe("validateOptions costs", () => {
  it("accepts a boolean costs option", () => {
    expect(() => validateOptions({ locales: ["de"], costs: true })).not.toThrow();
    expect(() => validateOptions({ locales: ["de"], costs: false })).not.toThrow();
  });

  it("rejects a non-boolean costs option", () => {
    expect(() => validateOptions({ locales: ["de"], costs: "yes" })).toThrow(/costs: /);
  });
});
