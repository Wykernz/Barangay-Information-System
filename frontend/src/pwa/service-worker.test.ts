import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

function worker() {
  const listeners: Record<string, (event: unknown) => void> = {};
  const cache = {
    addAll: vi.fn().mockResolvedValue(undefined),
    match: vi.fn().mockResolvedValue(new Response("shell")),
  };
  const caches = {
    open: vi.fn().mockResolvedValue(cache),
    keys: vi
      .fn()
      .mockResolvedValue([
        "bims-shell-previous",
        "bims-shell-current",
        "bims-offline-pending",
        "another-app",
      ]),
    delete: vi.fn().mockResolvedValue(true),
  };
  const self = {
    addEventListener: (name: string, fn: (event: unknown) => void) => {
      listeners[name] = fn;
    },
    location: { origin: "https://bims.test" },
    clients: { claim: vi.fn().mockResolvedValue(undefined) },
    skipWaiting: vi.fn(),
  };
  const source = readFileSync(
    new URL("./service-worker.js", import.meta.url),
    "utf8",
  )
    .replace("__BIMS_CACHE_NAME__", JSON.stringify("bims-shell-current"))
    .replace(
      "__BIMS_PRECACHE__",
      JSON.stringify(["/index.html", "/offline.html", "/assets/main-abc.js"]),
    );
  const fetch = vi.fn();
  class ShellRequest {
    constructor(
      public url: string,
      public options: unknown,
    ) {}
  }
  runInNewContext(source, {
    self,
    caches,
    URL,
    Response,
    Request: ShellRequest,
    fetch,
    Set,
    Promise,
  });
  return { listeners, caches, cache, self, fetch };
}
test.each([
  ["/api/v1/residents/", "GET", "cors"],
  ["/api/v1/session/", "GET", "navigate"],
  ["/api/v1/health/", "POST", "cors"],
  ["/media/photo.jpg", "GET", "cors"],
  ["/forms/kp/kp-page-01.pdf", "GET", "navigate"],
  ["/admin/", "GET", "navigate"],
  ["https://tiles.example.test/1/2/3.png", "GET", "cors"],
  ["/unknown", "GET", "navigate"],
  ["/assets/main-abc.js?private=value", "GET", "cors"],
])("never caches or intercepts %s (%s, %s)", (path, method, mode) => {
  const { listeners, caches } = worker();
  const respondWith = vi.fn();
  listeners.fetch({
    request: { url: new URL(path, "https://bims.test").href, method, mode },
    respondWith,
  });
  expect(respondWith).not.toHaveBeenCalled();
  expect(caches.open).not.toHaveBeenCalled();
});
test("shell install uses only its allowlist, omits credentials and never forces activation", async () => {
  const { listeners, cache, self } = worker();
  let work: Promise<unknown> | undefined;
  listeners.install({
    waitUntil: (promise: Promise<unknown>) => {
      work = promise;
    },
  });
  await work;
  expect(
    cache.addAll.mock.calls[0][0].map((r: { url: string }) => r.url),
  ).toEqual(["/index.html", "/offline.html", "/assets/main-abc.js"]);
  expect(cache.addAll.mock.calls[0][0][0].options.credentials).toBe("omit");
  expect(self.skipWaiting).not.toHaveBeenCalled();
});
test("activation removes only previous shell caches, preserving pending and unrelated stores", async () => {
  const { listeners, caches } = worker();
  let work: Promise<unknown> | undefined;
  listeners.activate({
    waitUntil: (promise: Promise<unknown>) => {
      work = promise;
    },
  });
  await work;
  expect(caches.delete).toHaveBeenCalledExactlyOnceWith("bims-shell-previous");
});
test("known app navigation opens cached shell and never saves a personalized document", async () => {
  const { listeners, cache, fetch } = worker();
  let response: Promise<Response> | undefined;
  listeners.fetch({
    request: {
      url: "https://bims.test/residents/test?tab=profile",
      method: "GET",
      mode: "navigate",
    },
    respondWith: (promise: Promise<Response>) => {
      response = promise;
    },
  });
  expect(await (await response)?.text()).toBe("shell");
  expect(cache.match).toHaveBeenCalledWith("/index.html");
  expect(fetch).not.toHaveBeenCalled();
});
