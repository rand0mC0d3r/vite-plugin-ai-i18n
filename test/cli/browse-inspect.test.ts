import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createInspector } from "../../src/cli/browse-inspect.js";
import type { RegistryEntry } from "../../src/types.js";

describe("createInspector", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "browse-inspect-"));
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const entry = { id: "greeting", location: "/app/page.ts:0" } as RegistryEntry;

  it("finds registered IDs and ignores inherited object properties", () => {
    const inspector = createInspector({ greeting: entry }, dir);
    expect(inspector.entry("greeting")).toBe(entry);
    expect(inspector.entry("constructor")).toBeUndefined();
    expect(inspector.entry("missing")).toBeUndefined();
  });

  it("resolves source files against the root and reads each one once", () => {
    writeFileSync(path.join(dir, "page.ts"), "first");
    const inspector = createInspector({}, dir);
    expect(inspector.readSource("page.ts")).toBe("first");
    writeFileSync(path.join(dir, "page.ts"), "second");
    expect(inspector.readSource("page.ts")).toBe("first");
  });

  it("returns undefined for a source file that cannot be read", () => {
    expect(createInspector({}, dir).readSource("absent.ts")).toBeUndefined();
  });
});
