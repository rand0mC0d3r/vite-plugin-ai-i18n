import { isPartialTranslationError, PartialTranslationError } from "../errors.js";
import { pluginError } from "../messages.js";
import type { Catalog, ProviderConfig, TranslateInput, TranslationProvider } from "../types.js";

/** A provider paired with the name used to refer to it in configuration and log messages. */
interface NamedProvider {
  name: string;
  provider: TranslationProvider;
}

/**
 * Tries providers in order. Messages a provider did not translate (a failed request, or a partial result) are sent to
 * the next provider. Throws only when nothing could be translated, or a PartialTranslationError when some messages are
 * still missing after every provider has been tried.
 *
 * @param providers Providers in the order they should be tried.
 * @param onFallback Called with a human-readable message each time a provider hands work to the next one.
 */
export class FallbackProvider implements TranslationProvider {
  constructor(
    private readonly providers: NamedProvider[],
    private readonly onFallback: (message: string) => void = () => {},
  ) {}

  async translate(input: TranslateInput): Promise<Catalog> {
    const result: Catalog = {};
    let remaining = input.messages;
    let firstError: unknown;
    let lastError: unknown;

    for (const [index, { name, provider }] of this.providers.entries()) {
      try {
        Object.assign(result, await provider.translate({ ...input, messages: remaining }));
      } catch (error) {
        firstError ??= error;
        lastError = error;
        if (isPartialTranslationError(error)) Object.assign(result, error.partial);
        const next = this.providers.at(index + 1);
        if (next && remaining.some((m) => !Object.hasOwn(result, m.id)))
          this.onFallback(`${name} failed (${errorMessage(error)}); sending the rest to ${next.name}.`);
      }
      remaining = remaining.filter((m) => !Object.hasOwn(result, m.id));
      if (!remaining.length) return result;
    }

    if (Object.keys(result).length === 0) throw firstError;
    throw new PartialTranslationError(
      `${remaining.length} messages failed to translate: ${errorMessage(lastError)}`,
      result,
      remaining.length,
    );
  }
}

/** Extracts a printable message from any thrown value. */
const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Type guard: true when the value is an object exposing a `translate` method. */
const isProvider = (value: unknown): value is TranslationProvider =>
  typeof value === "object" && value !== null && typeof (value as TranslationProvider).translate === "function";

/**
 * Normalizes the `provider` option to one provider. Returns undefined when no provider is configured.
 *
 * A single provider (or a bare provider object) is returned as is. A named map is validated, ordered so that `primary`
 * comes first, and wrapped in a {@link FallbackProvider} when it holds more than one entry.
 *
 * @throws If an entry is not a provider, or `primary` names a provider that is not configured.
 */
export function resolveProvider(
  config: ProviderConfig | undefined,
  onFallback?: (message: string) => void,
): TranslationProvider | undefined {
  if (config === undefined) return undefined;
  if (isProvider(config)) return config;

  const { primary, ...entries } = config;
  const named: NamedProvider[] = [];
  for (const [name, value] of Object.entries(entries)) {
    if (value === undefined) continue;
    if (!isProvider(value))
      throw pluginError(
        `provider "${name}" must be an object with a translate(input) method. Use hosted(), local(), or a provider class exported by vite-plugin-ai-auto-i18n.`,
      );
    named.push({ name, provider: value });
  }
  if (primary !== undefined) {
    const index = named.findIndex((entry) => entry.name === primary);
    if (index < 0)
      throw pluginError(
        `primary provider "${primary}" is not configured. Add it under provider in vite-i18n.config.js, or change primary to one of: ${named.map((entry) => entry.name).join(", ") || "none"}.`,
      );
    named.unshift(...named.splice(index, 1));
  }

  if (named.length === 0) return undefined;
  if (named.length === 1) return named[0].provider;
  return new FallbackProvider(named, onFallback);
}
