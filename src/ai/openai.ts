import { chatCompletionSchema } from "../schemas.js";
import type { Catalog, TranslateInput } from "../types.js";
import { BatchedProvider, type BatchedProviderOptions, systemPrompt, userContent } from "./base.js";

/** Default API endpoint for OpenAI-compatible chat completions. */
const OPENAI_BASE_URL = "https://api.openai.com/v1";

/** Options for an OpenAI or OpenAI-compatible chat completions endpoint. */
export interface OpenAICompatibleOptions extends BatchedProviderOptions {
  /** Sent as a bearer token. Omit it for servers that need no key, such as a local Ollama. */
  apiKey?: string;
  model: string;
  /**
   * API root. Defaults to OpenAI. Point it at any compatible service, for example `http://localhost:11434/v1` for
   * Ollama.
   */
  baseURL?: string | undefined;
}

/**
 * Translates batches through the `/chat/completions` endpoint. Requests use JSON mode so the reply is a parseable
 * object of translations.
 */
export class OpenAICompatibleProvider extends BatchedProvider<OpenAICompatibleOptions> {
  protected async request(input: TranslateInput): Promise<Catalog> {
    const { apiKey, model, baseURL = OPENAI_BASE_URL } = this.options;
    return this.complete(
      `${baseURL}/chat/completions`,
      apiKey !== undefined && apiKey !== "" ? { Authorization: `Bearer ${apiKey}` } : {},
      {
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt(input) },
          { role: "user", content: userContent(input.messages) },
        ],
      },
      chatCompletionSchema,
      (envelope) => envelope.choices[0].message.content ?? undefined,
      input,
      {
        provider: baseURL === OPENAI_BASE_URL ? "openai" : "openai-compatible",
        model,
        tokens: (envelope) => ({
          inputTokens: envelope.usage?.prompt_tokens ?? undefined,
          outputTokens: envelope.usage?.completion_tokens ?? undefined,
        }),
      },
    );
  }
}
