import { afterEach, describe, expect, it, vi } from "vitest";

import { formatAutoPluralMessage, formatMessage } from "../../src/runtime/format.js";

const FILES = "{count, plural, one {# file} other {# files}}";

describe("formatMessage", () => {
  afterEach(() => vi.restoreAllMocks());

  it("picks the plural category for the locale", () => {
    expect(formatMessage(FILES, "en", { count: 1 })).toBe("1 file");
    expect(formatMessage(FILES, "en", { count: 3 })).toBe("3 files");
    expect(formatMessage("{count, plural, one {# Datei} other {# Dateien}}", "de", { count: 1 })).toBe("1 Datei");
  });

  it("reuses the parsed message on repeated calls", () => {
    expect(formatMessage(FILES, "en", { count: 2 })).toBe("2 files");
    expect(formatMessage(FILES, "en", { count: 5 })).toBe("5 files");
  });

  it("formats generic currency values using the rendered locale's currency", () => {
    expect(formatMessage("Price: {price, number, currency}", "en-US", { price: 129.99 })).toBe("Price: $129.99");
    expect(formatMessage("Price: {price, number, currency}", "de-DE", { price: 129.99 })).toBe("Price: 129,99\u00a0€");
    expect(formatMessage("Price: {price, number, currency}", "en-GB", { price: 129.99 })).toBe("Price: £129.99");
    expect(formatMessage("Price: {price, number, currency}", "ja-JP", { price: 129.99 })).toBe("Price: ￥130");
    expect(formatMessage("Price: {price, number, currency}", "en-CA", { price: 129.99 })).toBe("Price: $129.99");
    expect(formatMessage("Price: {price, number, currency}", "en-IN", { price: 129.99 })).toBe("Price: ₹129.99");
    expect(formatMessage("Price: {price, number, currency}", "zh-CN", { price: 129.99 })).toBe("Price: ¥129.99");
    expect(formatMessage("Price: {price, number, currency}", "es", { price: 129.99 })).toBe("Price: 129,99\u00a0€");
  });

  it("does not depend on the operating system locale for generic currency", () => {
    expect(formatMessage("Price: {price, number, currency}", "en", { price: 129.99 })).toBe("Price: $129.99");
    expect(formatMessage("Price: {price, number, currency}", "en-GB", { price: 129.99 })).toBe("Price: £129.99");
  });

  it("formats explicit ISO currency codes", () => {
    expect(formatMessage("Price: {price, number, EUR}", "en", { price: 129.99 })).toBe("Price: €129.99");
    expect(formatMessage("Price: {price, number, EUR}", "de", { price: 129.99 })).toBe("Price: 129,99 €");
  });

  it("creates singular, zero and plural fallbacks for tt() count templates", () => {
    expect(formatAutoPluralMessage("{count} items", "en", { count: 0 })).toBe("No items");
    expect(formatAutoPluralMessage("{count} items", "en", { count: 1 })).toBe("1 item");
    expect(formatAutoPluralMessage("{count} items", "en", { count: 5 })).toBe("5 items");
  });

  it("uses the plain count template for non-English locales", () => {
    expect(formatAutoPluralMessage("{count} items", "de", { count: 1 })).toBe("1 items");
    expect(formatAutoPluralMessage("There is {count} file", "de-DE", { count: 2 })).toBe("There is 2 file");
  });

  it("uses the plain count template when the count is not a number", () => {
    expect(formatAutoPluralMessage("{count} items", "en", { count: "5" })).toBe("5 items");
  });

  it("formats number styles that are neither currency nor an ISO code with their default style", () => {
    expect(formatMessage("Done: {n, number, percent}", "en", { n: 0.5 })).toBe("Done: 50%");
  });

  it("keeps formatting correct after the formatter cache evicts old entries", () => {
    for (let i = 0; i < 510; i++) {
      expect(formatMessage(`Item ${i} {n}`, "en", { n: i })).toBe(`Item ${i} ${i}`);
    }
    expect(formatMessage("Item 0 {n}", "en", { n: 0 })).toBe("Item 0 0");
  });

  it("handles irregular English noun fallback patterns", () => {
    expect(formatAutoPluralMessage("{count} categories", "en", { count: 1 })).toBe("1 category");
    expect(formatAutoPluralMessage("{count} classes", "en", { count: 1 })).toBe("1 class");
    expect(formatAutoPluralMessage("{count} buses", "en", { count: 1 })).toBe("1 bus");
    expect(formatAutoPluralMessage("{count} boxes", "en", { count: 1 })).toBe("1 box");
  });

  it("preserves prefix wording and handles missing counts", () => {
    expect(formatAutoPluralMessage("There are {count} items", "en", { count: 1 })).toBe("There is 1 item");
    expect(formatAutoPluralMessage("{count}", "en", {})).toBe("{count}");
    expect(formatAutoPluralMessage("{count}", "en", { count: 1 })).toBe("1");
  });

  it("uses correct there-is and there-are wording in count fallbacks", () => {
    expect(formatAutoPluralMessage("There is {count} file", "en", { count: 1 })).toBe("There is 1 file");
    expect(formatAutoPluralMessage("There is {count} file", "en", { count: 2 })).toBe("There are 2 files");
    expect(formatAutoPluralMessage("There is {count} file", "en", { count: 0 })).toBe("There are no files");
    expect(formatAutoPluralMessage("there is {count} file", "en", { count: 2 })).toBe("there are 2 files");
    expect(formatAutoPluralMessage("THERE IS {count} file", "en", { count: 2 })).toBe("THERE ARE 2 files");
  });

  it("generalizes English verb and noun inflections in count fallbacks", () => {
    expect(formatAutoPluralMessage("She has {count} child", "en", { count: 1 })).toBe("She has 1 child");
    expect(formatAutoPluralMessage("She has {count} child", "en", { count: 2 })).toBe("She has 2 children");
    expect(formatAutoPluralMessage("She has {count} person", "en", { count: 2 })).toBe("She has 2 people");
    expect(formatAutoPluralMessage("They have {count} mouse", "en", { count: 1 })).toBe("They have 1 mouse");
    expect(formatAutoPluralMessage("There are {count} people", "en", { count: 1 })).toBe("There is 1 person");
    expect(formatAutoPluralMessage("There are {count} children", "en", { count: 2 })).toBe("There are 2 children");
    expect(formatAutoPluralMessage("THERE ARE {count} PEOPLE", "en", { count: 1 })).toBe("THERE IS 1 PERSON");
    expect(formatAutoPluralMessage("There are {count} category", "en", { count: 2 })).toBe("There are 2 categories");
  });

  it("returns the message unformatted and logs when a value is missing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(formatMessage("Hello {name}", "en", {})).toBe("Hello {name}");
    expect(warn).toHaveBeenCalledOnce();
  });

  it("returns the message unformatted and logs when it is not valid ICU", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(formatMessage("Use {", "en", { a: 1 })).toBe("Use {");
    expect(warn).toHaveBeenCalledOnce();
  });
});
