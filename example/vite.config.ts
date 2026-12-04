import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import autoI18n from "../src/index.js";

export default defineConfig({
  resolve: {
    alias: [
      // The example imports `tpick` from the package's `/tools` subpath, which maps to the browser-safe runtime entry, so
      // the plugin's Node code stays out of the bundle.
      {
        find: /^vite-plugin-ai-auto-i18n\/tools$/,
        replacement: fileURLToPath(new URL("../src/runtime/index.ts", import.meta.url)),
      },
      // The generated module imports the package's runtime subpath. Use the source so the example runs without a build.
      {
        find: /^vite-plugin-ai-auto-i18n\/runtime$/,
        replacement: fileURLToPath(new URL("../src/runtime/index.ts", import.meta.url)),
      },
    ],
  },
  plugins: [
    autoI18n(),
    react(),
  ],
});
