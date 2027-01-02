import { AxiosError } from "axios";
import { describe, expect, test } from "vitest";
import {
  formatRateLimitMessage,
  getRateLimitWaitSeconds,
  isRateLimitedError,
  MAX_RETRY_AFTER_SECONDS,
  parseRetryAfter,
  RateLimitError,
  readRetryAfterHeader,
} from "./rateLimit";

describe("parseRetryAfter", () => {
  test("accepts positive integer strings and numbers", () => {
    expect(parseRetryAfter("1")).toBe(1);
    expect(parseRetryAfter(" 42 ")).toBe(42);
    expect(parseRetryAfter(15)).toBe(15);
  });

  test("clamps oversized integers to MAX_RETRY_AFTER_SECONDS", () => {
    expect(parseRetryAfter(String(MAX_RETRY_AFTER_SECONDS + 500))).toBe(
      MAX_RETRY_AFTER_SECONDS,
    );
    expect(parseRetryAfter(99999)).toBe(MAX_RETRY_AFTER_SECONDS);
  });

  test.each([
    undefined,
    null,
    "",
    "   ",
    "0",
    "-5",
    "1.5",
    "01",
    "abc",
    "Wed, 21 Oct 2026 07:28:00 GMT",
    "9999999",
    0,
    -1,
    1.2,
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ])("rejects invalid Retry-After value: %p", (value) => {
    expect(parseRetryAfter(value)).toBeNull();
  });
});

describe("readRetryAfterHeader", () => {
  test("reads Fetch Headers case-insensitively", () => {
    expect(readRetryAfterHeader(new Headers({ "Retry-After": "12" }))).toBe(12);
    expect(readRetryAfterHeader(new Headers({ "retry-after": "bad" }))).toBe(
      null,
    );
    expect(readRetryAfterHeader(new Headers())).toBeNull();
  });

  test("reads plain object header maps case-insensitively", () => {
    expect(readRetryAfterHeader({ "RETRY-AFTER": "7" })).toBe(7);
    expect(readRetryAfterHeader({ "retry-after": "0" })).toBeNull();
    expect(readRetryAfterHeader(undefined)).toBeNull();
  });
});

describe("rate-limit error helpers", () => {
  test("detects RateLimitError and Axios 429 errors", () => {
    const axios429 = new AxiosError(
      "Too many",
      "ERR_BAD_REQUEST",
      undefined,
      undefined,
      {
        status: 429,
        data: {},
        statusText: "Too Many Requests",
        headers: { "retry-after": "9" },
        config: { headers: {} } as never,
      },
    );
    const axios503 = new AxiosError(
      "Unavailable",
      "ERR_BAD_RESPONSE",
      undefined,
      undefined,
      {
        status: 503,
        data: {},
        statusText: "Unavailable",
        headers: { "retry-after": "9" },
        config: { headers: {} } as never,
      },
    );

    expect(isRateLimitedError(new RateLimitError(5))).toBe(true);
    expect(getRateLimitWaitSeconds(new RateLimitError(5))).toBe(5);
    expect(isRateLimitedError(axios429)).toBe(true);
    expect(getRateLimitWaitSeconds(axios429)).toBe(9);
    expect(isRateLimitedError(axios503)).toBe(false);
    expect(getRateLimitWaitSeconds(axios503)).toBeNull();
    expect(isRateLimitedError(new Error("boom"))).toBe(false);
  });

  test("formats context-specific messages with and without seconds", () => {
    expect(formatRateLimitMessage(1, "login")).toBe(
      "Too many sign-in attempts. Wait 1 second before trying again.",
    );
    expect(formatRateLimitMessage(30, "login")).toBe(
      "Too many sign-in attempts. Wait 30 seconds before trying again.",
    );
    expect(formatRateLimitMessage(null, "registry")).toBe(
      "Too many requests. Wait briefly before trying again. Your draft was not cleared.",
    );
    expect(formatRateLimitMessage(12, "sync")).toBe(
      "Too many requests. Wait 12 seconds before trying again. Unconfirmed locations remain queued.",
    );
  });
});
