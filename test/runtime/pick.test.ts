import { describe, expect, it } from "vitest";

import { tpick } from "../../src/runtime/pick.js";

const ROLE = { admin: "Administrator", editor: "Editor", other: "User" };

describe("tpick", () => {
  it("returns the option matching the variable's value", () => {
    expect(tpick({ role: "editor" }, ROLE)).toBe("Editor");
  });

  it("uses the fallback option when no option matches", () => {
    expect(tpick({ role: "guest" }, ROLE)).toBe("User");
    expect(tpick({ role: "guest" }, ROLE, "admin")).toBe("Administrator");
  });

  it("returns Unknown when neither the value nor the fallback has an option", () => {
    expect(tpick({ role: "guest" }, { admin: "Administrator" })).toBe("Unknown");
    expect(tpick({ role: "guest" }, { admin: "Administrator" }, "missing")).toBe("Unknown");
  });

  it("returns the fallback when the variable object is empty", () => {
    expect(tpick({}, ROLE)).toBe("User");
  });

  it("matches numeric values by their string form", () => {
    expect(tpick({ count: 2 }, { "1": "one", "2": "two", other: "many" })).toBe("two");
  });

  it("does not match inherited property names", () => {
    expect(tpick({ role: "toString" }, { admin: "Administrator" })).toBe("Unknown");
    expect(tpick({ role: "constructor" }, ROLE)).toBe("User");
  });
});
