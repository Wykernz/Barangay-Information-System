import axios from "axios";
import { isRateLimitedError } from "../rateLimit";
import type { PendingLocationCommand } from "./locationCommand";

export const MAX_FOREGROUND_ATTEMPTS = 3;

export function retryableLocationFailure(error: unknown): boolean {
  if (isRateLimitedError(error)) return false;
  return (
    axios.isAxiosError(error) &&
    (!error.response || [502, 503, 504].includes(error.response.status)) &&
    !axios.isCancel(error)
  );
}

function ensureActive(signal: AbortSignal): void {
  if (signal.aborted)
    throw new DOMException(
      "Sync stopped when the screen locked.",
      "AbortError",
    );
}

export function foregroundPause(
  milliseconds: number,
  signal: AbortSignal,
): Promise<void> {
  ensureActive(signal);
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(
        new DOMException("Sync stopped when the screen locked.", "AbortError"),
      );
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export async function retryLocationUpload(
  command: PendingLocationCommand,
  options: {
    signal: AbortSignal;
    ready: () => Promise<boolean>;
    authorize: () => Promise<void>;
    send: (
      command: PendingLocationCommand,
      signal: AbortSignal,
    ) => Promise<unknown>;
    pause?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  },
): Promise<number> {
  const pause = options.pause ?? foregroundPause;
  for (let attempt = 1; attempt <= MAX_FOREGROUND_ATTEMPTS; attempt++) {
    ensureActive(options.signal);
    const reachable = await options.ready();
    ensureActive(options.signal);
    if (reachable) {
      await options.authorize();
      ensureActive(options.signal);
      try {
        await options.send(command, options.signal);
        ensureActive(options.signal);
        return attempt;
      } catch (error) {
        if (
          !retryableLocationFailure(error) ||
          attempt === MAX_FOREGROUND_ATTEMPTS
        )
          throw error;
      }
    } else if (attempt === MAX_FOREGROUND_ATTEMPTS) {
      throw new Error(
        "Barangay database is unavailable. The encrypted queue was not changed.",
      );
    }
    await pause(attempt * 1000, options.signal);
  }
  throw new Error("Location retry limit reached.");
}
