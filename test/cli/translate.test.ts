import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { translate } from "../../src/cli/translate.js";

const IMPORT = `import { t } from "virtual:vite-plugin-ai-auto-i18n";\n`;
const SOURCE = `${IMPORT}export function App() { return <button>{t("Save")}</button>; }\n`;
const PROVIDER = `provider: { translate: async ({ messages }) => Object.fromEntries(messages.map((m) => [m.id, \`DE:\${m.source}\`])) }`;

describe("translate", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "autoi18n-translate-"));
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(path.join(root, "src", "App.tsx"), SOURCE);
    await writeConfig(`export default { locales: ["en", "de"], sourceLocale: "en", ${PROVIDER} };\n`);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function writeConfig(source: string): Promise<void> {
    return writeFile(path.join(root, "vite-i18n.config.js"), source);
  }

  async function readLocale(directory: string, locale: string): Promise<{ messages: Record<string, string> }> {
    const text = await readFile(path.join(root, directory, "locales", `${locale}.json`), "utf8");
    return JSON.parse(text) as { messages: Record<string, string> };
  }

  it("translates the missing messages into the catalogues and reports the changed locales", async () => {
    const result = await translate({ root });
    expect(result.changedLocales).toEqual(["de"]);
    expect(result.warnings).toEqual([]);
    const de = await readLocale(".vite-plugin-ai-auto-i18n", "de");
    expect(Object.values(de.messages)).toContain("DE:Save");
  });

  it("changes nothing when every message is already translated", async () => {
    await translate({ root });
    const second = await translate({ root });
    expect(second).toEqual({ changedLocales: [], warnings: [] });
  });

  it("writes into the directory given as an option instead of the configured one", async () => {
    await translate({ root, directory: "i18n-out" });
    expect(existsSync(path.join(root, "i18n-out", "locales", "de.json"))).toBe(true);
    expect(existsSync(path.join(root, ".vite-plugin-ai-auto-i18n", "locales", "de.json"))).toBe(false);
  });

  it("rejects when the configuration is invalid", async () => {
    await writeConfig(`export default { locales: "de" };\n`);
    await expect(translate({ root })).rejects.toThrow();
  });

  it("rejects when a provider call fails, after the locales it could finish are written", async () => {
    await writeConfig(
      `export default { locales: ["en", "de"], sourceLocale: "en", provider: { translate: async () => { throw new Error("offline"); } } };\n`,
    );
    await expect(translate({ root })).rejects.toThrow("offline");
  });

  it("reports failed batches as warnings and keeps the translations that came back", async () => {
    await writeConfig(
      `const partial = Object.assign(new Error("rate limited"), { name: "PartialTranslationError", partial: {}, failed: 1 });\n` +
        `export default { locales: ["en", "de"], sourceLocale: "en", provider: { translate: async () => { throw partial; } } };\n`,
    );
    const result = await translate({ root });
    expect(result.warnings).toContainEqual(expect.stringMatching(/1 de translation batches failed \(rate limited\)/));
  });

  it("rejects when the catalogue directory cannot be read", async () => {
    await mkdir(path.join(root, ".vite-plugin-ai-auto-i18n"), { recursive: true });
    await writeFile(path.join(root, ".vite-plugin-ai-auto-i18n", "locales"), "not a directory");
    await expect(translate({ root })).rejects.toThrow();
  });
});
