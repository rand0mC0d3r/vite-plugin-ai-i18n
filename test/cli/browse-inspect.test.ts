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
    const inspector = createInspector({ greeting: entry });
    expect(inspector.entry("greeting")).toBe(entry);
    expect(inspector.entry("constructor")).toBeUndefined();
    expect(inspector.entry("missing")).toBeUndefined();
  });

  it("reads each source file once and keeps the text for later redraws", () => {
    const file = path.join(dir, "page.ts");
    writeFileSync(file, "first");
    const inspector = createInspector({});
    expect(inspector.readSource(file)).toBe("first");
    writeFileSync(file, "second");
    expect(inspector.readSource(file)).toBe("first");
  });

  it("returns undefined for a source file that cannot be read", () => {
    expect(createInspector({}).readSource(path.join(dir, "absent.ts"))).toBeUndefined();
  });
});
