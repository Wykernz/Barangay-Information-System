export type Connection = "checking" | "reachable" | "unavailable";

/** A JSON response from the authenticated readiness API proves server reachability.
 * A 503 means the primary database check failed. This is not record authorization. */
export async function checkServer(signal: AbortSignal): Promise<Connection> {
  try {
    const response = await fetch("/api/v1/readiness/", {
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal,
      headers: { Accept: "application/json" },
    });
    const json = response.headers
      .get("content-type")
      ?.includes("application/json");
    return json && [200, 401, 403].includes(response.status)
      ? "reachable"
      : "unavailable";
  } catch {
    return "unavailable";
  }
}
