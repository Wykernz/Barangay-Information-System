import axios from "axios";

export const MAX_RETRY_AFTER_SECONDS = 3600;

export type RateLimitContext = "login" | "registry" | "sync";

export class RateLimitError extends Error {
  readonly status = 429;
  readonly retryAfter: number | null;

  constructor(retryAfter: number | null, message?: string) {
    super(message ?? formatRateLimitMessage(retryAfter, "sync"));
    this.name = "RateLimitError";
    this.retryAfter = retryAfter;
  }
}

export function parseRetryAfter(raw: unknown): number | null {
  let text: string;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw <= 0) {
      return null;
    }
    return Math.min(raw, MAX_RETRY_AFTER_SECONDS);
  }
  if (typeof raw !== "string") return null;
  text = raw.trim();
  if (!/^[1-9][0-9]{0,5}$/.test(text)) return null;
  const parsed = Number.parseInt(text, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
  return Math.min(parsed, MAX_RETRY_AFTER_SECONDS);
}

export function readRetryAfterHeader(headers: unknown): number | null {
  if (!headers || typeof headers !== "object") return null;
  if (
    "get" in headers &&
    typeof (headers as { get?: unknown }).get === "function"
  ) {
    const value = (headers as { get: (name: string) => unknown }).get(
      "retry-after",
    );
    return parseRetryAfter(value);
  }
  for (const [key, value] of Object.entries(
    headers as Record<string, unknown>,
  )) {
    if (key.toLowerCase() === "retry-after") {
      return parseRetryAfter(value);
    }
  }
  return null;
}

export function isRateLimitedError(error: unknown): boolean {
  return (
    error instanceof RateLimitError ||
    (axios.isAxiosError(error) && error.response?.status === 429)
  );
}

export function getRateLimitWaitSeconds(error: unknown): number | null {
  if (error instanceof RateLimitError) return error.retryAfter;
  if (axios.isAxiosError(error) && error.response?.status === 429) {
    return readRetryAfterHeader(error.response.headers);
  }
  return null;
}

export function formatRateLimitMessage(
  waitSeconds: number | null,
  context: RateLimitContext,
): string {
  const waitPhrase =
    waitSeconds !== null && waitSeconds > 0
      ? `Wait ${waitSeconds} ${waitSeconds === 1 ? "second" : "seconds"} before trying again.`
      : "Wait briefly before trying again.";

  if (context === "login") {
    return `Too many sign-in attempts. ${waitPhrase}`;
  }
  if (context === "sync") {
    return `Too many requests. ${waitPhrase} Unconfirmed locations remain queued.`;
  }
  return `Too many requests. ${waitPhrase} Your draft was not cleared.`;
}
