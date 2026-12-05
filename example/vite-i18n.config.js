import { fileURLToPath } from "node:url";

import { loadEnv } from "vite";
import { hostedFromEnv, HostedService } from "vite-plugin-ai-auto-i18n";

export default ({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL(".", import.meta.url)), "");

  return {
    locales: ["en", "de", "fr"],
    sourceLocale: "en",
    delivery: "runtime",
    failOnMissingProvider: true,
    debug: true,
    costs: true,
    provider: {
      anthropic: hostedFromEnv(HostedService.Anthropic, { apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL }),
      openai: hostedFromEnv(HostedService.OpenAI, { apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL }),
    },
  };
};
