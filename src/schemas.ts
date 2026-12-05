import {
  array,
  boolean,
  literal,
  narrow,
  number,
  object,
  optional,
  record,
  type Schema,
  string,
  union,
} from "./validator.js";

// Node-side validation only. Nothing here may be imported by the runtime module, which is embedded via toString().

/** A key that may be absent or explicitly `undefined`, as in options set from unset environment variables. */
const optionalUndefined = <T>(schema: Schema<T>) => optional(union(schema, literal(undefined)));

/** A token count that may be absent or null, as some servers send for usage they do not measure. */
const tokenCount = optional(union(number, literal(null)));

/** Shape of an OpenAI-compatible chat completion response. It must contain at least one choice. */
export const chatCompletionSchema = object({
  choices: array(object({ message: object({ content: optional(union(string, literal(null))) }) }), { nonEmpty: true }),
  usage: optional(union(object({ prompt_tokens: tokenCount, completion_tokens: tokenCount }), literal(null))),
});

/** Shape of an Anthropic Messages API response. Only text blocks carry translations. */
export const anthropicMessageSchema = object({
  content: array(object({ type: string, text: optional(string) })),
  usage: optional(union(object({ input_tokens: tokenCount, output_tokens: tokenCount }), literal(null))),
});

/** Shape of a Gemini `generateContent` response. Each candidate's text parts hold the reply. */
export const geminiResponseSchema = object({
  candidates: array(
    object({ content: optional(object({ parts: optional(array(object({ text: optional(string) }))) })) }),
  ),
  usageMetadata: optional(
    union(object({ promptTokenCount: tokenCount, candidatesTokenCount: tokenCount }), literal(null)),
  ),
});

// The model's reply must be a JSON object; individual values are checked per ID by the caller.
/** Validates a model reply as an object keyed by message ID. */
export const translationMapSchema = record;

/** Validates a locale file (`messages` and `sources` maps) read from disk. */
export const localeFileSchema = object({ messages: record, sources: record });

/** Validates a registry entry read from `registry.json`. Keys not listed here are dropped from the result. */
export const registryEntrySchema = object({
  id: string,
  source: string,
  component: string,
  fingerprint: string,
  autoPlural: optionalUndefined(boolean),
  hint: optionalUndefined(string),
  location: string,
  status: union(literal("active"), literal("orphaned")),
  firstSeen: string,
  lastSeen: string,
});

/** Validates a recorded AI call read from `registry.json`. Keys not listed here are dropped from the result. */
export const callCostSchema = object({
  id: string,
  at: string,
  sourceLocale: string,
  locale: string,
  provider: string,
  model: string,
  ids: array(string),
  inputTokens: optionalUndefined(number),
  outputTokens: optionalUndefined(number),
  cost: optionalUndefined(number),
});

/**
 * Validates the top level of `registry.json`. Entries and costs are checked one at a time when they are loaded. `costs`
 * is optional so registries written before it existed still load.
 */
export const registryFileSchema = object({ version: literal(1), entries: record, costs: optional(record) });

const nonEmptyString = narrow(string, (value) => value.length > 0, "a non-empty string");

/**
 * A simple BCP 47 tag such as `de`, `zh-Hant-TW` or `en-US-u-ca-buddhist`. Locales become file names, so nothing else
 * is allowed.
 */
export const LOCALE_TAG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/;
const localeTag = narrow(string, (value) => LOCALE_TAG.test(value), "a locale tag");

/**
 * Validates the plugin options. `validateOptions` in `index.ts` runs it at startup and reports every failure at once.
 * Optional keys also accept `undefined`, so options set from possibly-unset environment variables are allowed.
 */
export const optionsSchema = object(
  {
    locales: array(localeTag),
    sourceLocale: optionalUndefined(localeTag),
    delivery: optionalUndefined(union(literal("build"), literal("runtime"))),
    locale: optionalUndefined(localeTag),
    include: optionalUndefined(array(string)),
    exclude: optionalUndefined(array(string)),
    directory: optionalUndefined(nonEmptyString),
    provider: optionalUndefined(record),
    failOnMissingProvider: optionalUndefined(boolean),
    onAmbiguous: optionalUndefined(union(literal("warn"), literal("error"))),
    orphanRetentionMinutes: optionalUndefined(
      union(
        narrow(number, (value) => value >= 0, "a number >= 0"),
        literal(Infinity),
      ),
    ),
    localeConcurrency: optionalUndefined(narrow(number, (value) => value >= 1, "a number >= 1")),
    debug: optionalUndefined(boolean),
    costs: optionalUndefined(boolean),
  },
  "reject",
);
