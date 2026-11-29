export type Connection = "checking" | "reachable" | "unavailable";

/** A real response from the authenticated session API proves server reachability,
 * not permission to use records. Do not retain the response or read its body. */
export async function checkServer(signal: AbortSignal): Promise<Connection> {
  try {
    const response = await fetch("/api/v1/session/", {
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
