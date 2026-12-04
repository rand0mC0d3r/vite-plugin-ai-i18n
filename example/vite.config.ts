import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import autoI18n from "vite-plugin-ai-auto-i18n";

export default defineConfig({
  plugins: [autoI18n(), react()],
});
