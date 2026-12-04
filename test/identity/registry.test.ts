import { describe, expect, it } from "vitest";

import { parseLocation } from "../../src/identity/registry.js";

describe("parseLocation", () => {
  it("splits a stored location into its file and offset at the last colon", () => {
    expect(parseLocation("/app/src/page.ts:42")).toEqual({ file: "/app/src/page.ts", start: 42 });
  });

  it("keeps a Windows drive letter in the file part", () => {
    expect(parseLocation("C:/app/src/page.ts:7")).toEqual({ file: "C:/app/src/page.ts", start: 7 });
  });
});
