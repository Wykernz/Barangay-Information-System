import { readRetryAfterHeader } from "../rateLimit";

export type Connection = "checking" | "reachable" | "unavailable";

export type ServerCheckResult = {
  connection: Connection;
  rateLimited: boolean;
  retryAfter: number | null;
};

/** A JSON response from the authenticated readiness API proves server reachability.
 * A 503 means the primary database check failed. A 429 returns rate-limit wait metadata.
 * This is not record authorization. */
export async function checkServerStatus(
  signal: AbortSignal,
): Promise<ServerCheckResult> {
  try {
    const response = await fetch("/api/v1/readiness/", {
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal,
      headers: { Accept: "application/json" },
    });
    if (response.status === 429) {
      return {
        connection: "unavailable",
        rateLimited: true,
        retryAfter: readRetryAfterHeader(response.headers),
      };
    }
    const json = response.headers
      .get("content-type")
      ?.includes("application/json");
    return {
      connection:
        json && [200, 401, 403].includes(response.status)
          ? "reachable"
          : "unavailable",
      rateLimited: false,
      retryAfter: null,
    };
  } catch {
    return {
      connection: "unavailable",
      rateLimited: false,
      retryAfter: null,
    };
  }
}

export async function checkServer(signal: AbortSignal): Promise<Connection> {
  return (await checkServerStatus(signal)).connection;
}
