import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AnthropicProvider } from "../../src/ai/anthropic.js";
import { GeminiProvider } from "../../src/ai/gemini.js";
import { OpenAICompatibleProvider } from "../../src/ai/openai.js";
import { hosted, hostedFromEnv, HostedService, local, localFromEnv, LocalService } from "../../src/ai/presets.js";
import type { TranslationRequest } from "../../src/types.js";

const request: TranslationRequest = { id: "a", source: "Save", context: "" };
const input = { sourceLocale: "en", targetLocale: "de", messages: [request] };

/** Narrows an optional provider for tests, failing loudly if the factory returned nothing. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("expected a provider");
  return value;
}
const chatResponse = () =>
  new Response(
    JSON.stringify({
      choices: [{ message: { role: "assistant", content: JSON.stringify({ a: "Speichern" }) }, finish_reason: "stop" }],
    }),
  );

describe("provider presets", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockImplementation(() => Promise.resolve(chatResponse()));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("skips hosted and local services without a key or model", () => {
    expect(hosted(HostedService.Mistral, undefined)).toBeUndefined();
    expect(hosted(HostedService.Gemini, "")).toBeUndefined();
    expect(local(LocalService.Ollama, undefined)).toBeUndefined();
  });

  it("sends hosted requests to the service endpoint with its default model unless overridden", async () => {
    await must(hosted(HostedService.Mistral, "key")).translate(input);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.mistral.ai/v1/chat/completions");
    expect((JSON.parse(init.body as string) as { model: string }).model).toBe("mistral-small-latest");

    fetchMock.mockClear();
    await must(hosted(HostedService.Mistral, "key", "mistral-large-latest")).translate(input);
    expect(
      (JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string) as { model: string }).model,
    ).toBe("mistral-large-latest");
  });

  it("uses the local runtime's default address, or the given override", async () => {
    await must(local(LocalService.Ollama, "qwen2.5:7b")).translate(input);
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe("http://localhost:11434/v1/chat/completions");

    fetchMock.mockClear();
    await must(local(LocalService.Ollama, "qwen2.5:7b", "http://gpu-box:11434/v1")).translate(input);
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe("http://gpu-box:11434/v1/chat/completions");
  });

  it("returns the provider class for each hosted service", () => {
    expect(hosted(HostedService.Anthropic, "key")).toBeInstanceOf(AnthropicProvider);
    expect(hosted(HostedService.Gemini, "key", "gemini-test")).toBeInstanceOf(GeminiProvider);
    expect(hosted(HostedService.Mistral, "key")).toBeInstanceOf(OpenAICompatibleProvider);
  });

  it("skips hosted services whose key is missing or empty, even with a model", () => {
    expect(hostedFromEnv(HostedService.Mistral, {})).toBeUndefined();
    expect(hostedFromEnv(HostedService.Mistral, { apiKey: "", model: "m" })).toBeUndefined();
  });

  it("uses the hosted model override from the given values", async () => {
    const provider = must(hostedFromEnv(HostedService.Mistral, { apiKey: "key", model: "mistral-large-latest" }));
    await provider.translate(input);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((JSON.parse(init.body as string) as { model: string }).model).toBe("mistral-large-latest");
  });

  it("skips local runtimes without a model and uses the given base URL", async () => {
    expect(localFromEnv(LocalService.Ollama, { baseURL: "http://gpu-box:11434/v1" })).toBeUndefined();

    await must(
      localFromEnv(LocalService.Ollama, { model: "qwen2.5:7b", baseURL: "http://gpu-box:11434/v1" }),
    ).translate(input);
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe("http://gpu-box:11434/v1/chat/completions");
  });
});
