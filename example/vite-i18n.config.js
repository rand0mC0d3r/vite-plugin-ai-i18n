import { fileURLToPath } from "node:url";

import { loadEnv } from "vite";

import { hostedFromEnv, HostedService } from "../src/index.js";

export default ({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL("..", import.meta.url)), "");

  return {
    locales: ["en", "de", "fr", "ro"],
    sourceLocale: "en",
    delivery: "runtime",
    failOnMissingProvider: true,
    debug: true,
    provider: {
      anthropic: hostedFromEnv(HostedService.Anthropic, { apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL }),
      openai: hostedFromEnv(HostedService.OpenAI, { apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL }),
    },
  };
};
