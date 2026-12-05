/** A `t("...")` string found in a source file, before it has an ID. */
export interface ExtractedMessage {
  /** The source text. */
  source: string;
  /** Source file the message was found in. */
  file: string;
  /** Character offsets of the `t("...")` call in the file. */
  start: number;
  end: number;
  /** Offset of the values argument in `t("...", values)`. Undefined when the call has no values. */
  valuesStart?: number | undefined;
  /** True for `tt()`, which asks providers to generate natural-language ICU plural defaults. */
  autoPlural?: boolean | undefined;
  /** Optional static hint passed to providers: count wording for `tt()`, or English context for `tauto()`. */
  hint?: string | undefined;
  /** Enclosing component name. Used with `fingerprint` to match a message to its registry entry. */
  component: string;
  /** Hash of the normalized source, used to match registry entries. */
  fingerprint: string;
}
/** A message with the stable ID that the registry assigned to it. */
export type ResolvedMessage = ExtractedMessage & { id: string };
/** One message remembered in the registry. Entries are kept across builds so stable IDs survive edits. */
export type RegistryEntry = Pick<ExtractedMessage, "source" | "component" | "fingerprint"> & {
  id: string;
  autoPlural?: boolean | undefined;
  hint?: string | undefined;
  location: string;
  status: "active" | "orphaned";
  firstSeen: string;
  lastSeen: string;
};
/** One AI request recorded in the registry when cost tracking is on. Stored under `costs`, keyed by its `call_` ID. */
export interface CallCost {
  id: string;
  /** When the request completed, as an ISO timestamp. */
  at: string;
  sourceLocale: string;
  locale: string;
  provider: string;
  model: string;
  /** IDs of the messages sent in this request. */
  ids: string[];
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
  /** Estimated USD cost. Undefined when the model has no price or the server reported no token counts. */
  cost?: number | undefined;
}
/**
 * The persisted `registry.json`: all known messages keyed by ID, and every AI call made with cost tracking on, keyed by
 * its ID. `version` allows a future format change.
 */
export interface Registry {
  version: 1;
  entries: Record<string, RegistryEntry>;
  costs: Record<string, CallCost>;
}
/** Maps message IDs to text. */
export type Catalog = Record<string, string>;
/** A message that needs a translation, as sent to a provider. */
export interface TranslationRequest {
  id: string;
  source: string;
  /** Enclosing component name, so providers can pick the right UI wording. */
  context: string;
  /** Generate language-specific ICU plural branches for this natural-language count template. */
  autoPlural?: boolean | undefined;
  /** Optional author hint: special count wording for an auto-plural message, or free-form context otherwise. */
  hint?: string | undefined;
}
/** What one completed AI request used, reported to `onUsage` when cost logging is enabled. */
export interface UsageReport {
  /** Provider family: `anthropic`, `gemini`, `openai` (api.openai.com) or `openai-compatible` for any other endpoint. */
  provider: string;
  model: string;
  /** IDs of the messages sent in this request. */
  ids: string[];
  /** Undefined when the server did not report token counts. */
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
}
/** One translation call: the locale pair and the messages to translate between them. */
export interface TranslateInput {
  sourceLocale: string;
  targetLocale: string;
  messages: TranslationRequest[];
  /** Called once per AI request that returned translations. Providers that do not report usage never call it. */
  onUsage?: (report: UsageReport) => void;
}
/**
 * Translates a batch of messages into one target locale. Return a catalogue with a key for each message that was
 * translated. Missing keys are left untranslated. Throw a `PartialTranslationError` to keep the keys already done.
 */
export interface TranslationProvider {
  translate(input: TranslateInput): Promise<Catalog>;
}
/**
 * Named providers. The services listed in the README have typed keys so editors can suggest them; any other name is
 * accepted through the index signature.
 */
export interface NamedProviders {
  primary?: string | undefined;
  anthropic?: TranslationProvider | undefined;
  gemini?: TranslationProvider | undefined;
  openai?: TranslationProvider | undefined;
  mistral?: TranslationProvider | undefined;
  groq?: TranslationProvider | undefined;
  deepseek?: TranslationProvider | undefined;
  openrouter?: TranslationProvider | undefined;
  xai?: TranslationProvider | undefined;
  cerebras?: TranslationProvider | undefined;
  perplexity?: TranslationProvider | undefined;
  together?: TranslationProvider | undefined;
  fireworks?: TranslationProvider | undefined;
  huggingface?: TranslationProvider | undefined;
  deepinfra?: TranslationProvider | undefined;
  sambanova?: TranslationProvider | undefined;
  moonshot?: TranslationProvider | undefined;
  ollama?: TranslationProvider | undefined;
  lmstudio?: TranslationProvider | undefined;
  llamacpp?: TranslationProvider | undefined;
  vllm?: TranslationProvider | undefined;
  localai?: TranslationProvider | undefined;
  dockermodelrunner?: TranslationProvider | undefined;
  [name: string]: TranslationProvider | string | undefined;
}
/**
 * A single provider, or named providers. In the named form, `primary` picks the provider tried first; the rest are
 * fallbacks in declaration order. Entries set to `undefined` are skipped, so unconfigured providers can stay in the
 * map.
 */
export type ProviderConfig = TranslationProvider | NamedProviders;
