import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadI18nConfig } from "../src/config-file.js";
import autoI18n from "../src/index.js";

const env = { command: "build", mode: "test" } as const;

describe("loadI18nConfig", () => {
  let root: string;
  const configFile = () => path.join(root, "vite-i18n.config.js");

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "autoi18n-config-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("loads the default export of vite-i18n.config.js from the Vite root", async () => {
    await writeFile(configFile(), `export default { locales: ["en", "de"], sourceLocale: "en" };\n`);
    await expect(loadI18nConfig(root, env)).resolves.toEqual({ locales: ["en", "de"], sourceLocale: "en" });
  });

  it("explains how to create the file when it is missing", async () => {
    await expect(loadI18nConfig(root, env)).rejects.toThrow(/vite-i18n\.config\.js was not found.*export default/s);
  });

  it("says how to fix a file with a syntax error", async () => {
    await writeFile(configFile(), "export default {");
    await expect(loadI18nConfig(root, env)).rejects.toThrow(/could not load vite-i18n\.config\.js.*syntax errors/s);
  });

  it("rejects a default export that is not an object", async () => {
    await writeFile(configFile(), `export default "en";\n`);
    await expect(loadI18nConfig(root, env)).rejects.toThrow(/could not load vite-i18n\.config\.js.*default export/s);
  });
});

describe("autoI18n()", () => {
  it("returns the plugin when called with no arguments", () => {
    expect(autoI18n()).toMatchObject({ name: "vite-plugin-ai-auto-i18n" });
  });

  it("throws when it is given options, which now belong in vite-i18n.config.js", () => {
    expect(() => autoI18n({ locales: ["en", "de"] } as never)).toThrow(
      /no longer takes options.*vite-i18n\.config\.js/s,
    );
  });
});
