import { fileURLToPath } from "node:url";

import { loadEnv } from "vite";

import { hostedFromEnv, HostedService, localFromEnv, LocalService } from "../src/index.js";

// Plugin options for the example. Vite calls this with the config env, so `mode` picks up the matching .env files.
export default ({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL("..", import.meta.url)), "");

  return {
    locales: ["en", "de", "fr", "ro"],
    sourceLocale: "en",
    delivery: "runtime",
    failOnMissingProvider: true,
    debug: true,
    provider: {
      // Set PRIMARY_PROVIDER to a configured name to choose the first provider tried. Otherwise the order below applies.
      primary: env.PRIMARY_PROVIDER || undefined,

      anthropic: hostedFromEnv(HostedService.Anthropic, { apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL }),
      openai: hostedFromEnv(HostedService.OpenAI, { apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL }),

      ollama: localFromEnv(LocalService.Ollama, { model: env.OLLAMA_MODEL, baseURL: env.OLLAMA_BASE_URL }),
    },
  };
};
