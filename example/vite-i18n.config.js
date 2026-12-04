import { fileURLToPath } from "node:url";

import { loadEnv } from "vite";

import { hosted, HostedService, local, LocalService } from "../src/index.js";

// Plugin options for the example. Vite calls this with the config env, so `mode` picks up the matching .env files.
export default ({ mode }) => {
  // Reads provider keys from the repo-root .env.local (git-ignored) as well as the process environment.
  const env = { ...loadEnv(mode, fileURLToPath(new URL("..", import.meta.url)), ""), ...process.env };

  // Each helper takes the variable prefix, so `"ANTHROPIC"` reads `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL`.
  const hostedFromEnv = (service, prefix) => hosted(service, env[`${prefix}_API_KEY`], env[`${prefix}_MODEL`]);

  const localFromEnv = (service, prefix) => local(service, env[`${prefix}_MODEL`], env[`${prefix}_BASE_URL`]);

  return {
    locales: ["en", "de", "fr", "ro"],
    sourceLocale: "en",
    delivery: "runtime",
    failOnMissingProvider: true,
    debug: true,
    provider: {
      // Set PRIMARY_PROVIDER to a configured name to choose the first provider tried. Otherwise the order below applies.
      primary: env["PRIMARY_PROVIDER"] === "" ? undefined : env["PRIMARY_PROVIDER"],

      // Hosted providers
      anthropic: hostedFromEnv(HostedService.Anthropic, "ANTHROPIC"),
      cerebras: hostedFromEnv(HostedService.Cerebras, "CEREBRAS"),
      deepinfra: hostedFromEnv(HostedService.DeepInfra, "DEEPINFRA"),
      deepseek: hostedFromEnv(HostedService.DeepSeek, "DEEPSEEK"),
      fireworks: hostedFromEnv(HostedService.Fireworks, "FIREWORKS"),
      gemini: hostedFromEnv(HostedService.Gemini, "GEMINI"),
      groq: hostedFromEnv(HostedService.Groq, "GROQ"),
      huggingface: hostedFromEnv(HostedService.HuggingFace, "HUGGINGFACE"),
      mistral: hostedFromEnv(HostedService.Mistral, "MISTRAL"),
      moonshot: hostedFromEnv(HostedService.Moonshot, "MOONSHOT"),
      openai: hostedFromEnv(HostedService.OpenAI, "OPENAI"),
      openrouter: hostedFromEnv(HostedService.OpenRouter, "OPENROUTER"),
      perplexity: hostedFromEnv(HostedService.Perplexity, "PERPLEXITY"),
      sambanova: hostedFromEnv(HostedService.SambaNova, "SAMBANOVA"),
      together: hostedFromEnv(HostedService.Together, "TOGETHER"),
      xai: hostedFromEnv(HostedService.XAI, "XAI"),

      // LocalAI and llama.cpp both default to port 8080; set the base URL of whichever one you run.
      llamacpp: localFromEnv(LocalService.LlamaCpp, "LLAMACPP"),
      lmstudio: localFromEnv(LocalService.LMStudio, "LMSTUDIO"),
      localai: localFromEnv(LocalService.LocalAI, "LOCALAI"),
      ollama: localFromEnv(LocalService.Ollama, "OLLAMA"),
      vllm: localFromEnv(LocalService.VLLM, "VLLM"),

      // Docker-based local model runner
      dockermodelrunner: localFromEnv(LocalService.DockerModelRunner, "DOCKERMODELRUNNER"),
    },
  };
};
