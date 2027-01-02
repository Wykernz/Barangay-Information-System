import { afterEach, expect, test, vi } from "vitest";
import { checkServer, checkServerStatus } from "./connection";
afterEach(() => vi.unstubAllGlobals());
test.each([200, 401, 403])(
  "real JSON API response %s proves reachability, not sign-in",
  async (status) => {
    const fetch = vi.fn().mockResolvedValue(
      new Response("{}", {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    expect(await checkServer(new AbortController().signal)).toBe("reachable");
    expect(fetch.mock.calls[0][0]).toBe("/api/v1/readiness/");
    expect(fetch.mock.calls[0][1].cache).toBe("no-store");
  },
);
test.each([200, 404, 500, 503])(
  "HTML/proxy response %s cannot be mistaken for the API",
  async (status) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<html />", {
          status,
          headers: { "content-type": "text/html" },
        }),
      ),
    );
    expect(await checkServer(new AbortController().signal)).toBe("unavailable");
  },
);
test("network failure is unavailable even if the browser claims to be online", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
  );
  expect(await checkServer(new AbortController().signal)).toBe("unavailable");
});

test("database readiness failure is unavailable", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response('{"status":"unavailable"}', {
        status: 503,
        headers: { "content-type": "application/json" },
      }),
    ),
  );
  expect(await checkServer(new AbortController().signal)).toBe("unavailable");
});

test("429 readiness returns rateLimited metadata with parsed integer Retry-After", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response('{"detail":"Try again later."}', {
        status: 429,
        headers: {
          "content-type": "application/json",
          "Retry-After": "18",
        },
      }),
    ),
  );
  expect(await checkServerStatus(new AbortController().signal)).toEqual({
    connection: "unavailable",
    rateLimited: true,
    retryAfter: 18,
  });
});

test("429 readiness ignores malformed Retry-After values", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response('{"detail":"Try again later."}', {
        status: 429,
        headers: {
          "content-type": "application/json",
          "Retry-After": "invalid-date",
        },
      }),
    ),
  );
  expect(await checkServerStatus(new AbortController().signal)).toEqual({
    connection: "unavailable",
    rateLimited: true,
    retryAfter: null,
  });
});
