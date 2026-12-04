import { readFileSync } from "node:fs";

import type { RegistryEntry } from "../types.js";
import type { Inspector } from "./browse-model.js";

function readText(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * Reads the registry entries and source files for the details pane. Each source file is read once and kept, so that
 * redrawing on every keypress does not touch the disk again.
 */
export function createInspector(entries: Record<string, RegistryEntry>): Inspector {
  const sources = new Map<string, string | undefined>();
  return {
    entry: (id) => (Object.hasOwn(entries, id) ? entries[id] : undefined),
    readSource: (file) => {
      if (!sources.has(file)) sources.set(file, readText(file));
      return sources.get(file);
    },
  };
}
