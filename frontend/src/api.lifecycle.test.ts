// @vitest-environment jsdom
import { AxiosError, type AxiosResponse } from "axios";
import { expect, test, vi } from "vitest";
import { api, getSession } from "./api";
import * as vault from "./pwa/offlineVault";
import { announceLifecycleChange, watchLifecycleChange } from "./pwa/lifecycle";

test.each(["session change", "screen abort"])(
  "%s cancels direct API work before a subsequent mutation",
  async (reason) => {
    let finish!: () => void;
    let signal!: AbortSignal;
    const mutation = vi.fn();
    const screen = new AbortController();
    const pending = api
      .get("auth/csrf/", {
        signal: screen.signal,
        adapter: (config) =>
          new Promise<AxiosResponse>((resolve) => {
            signal = config.signal as AbortSignal;
            finish = () =>
              resolve({
                data: {},
                status: 200,
                statusText: "OK",
                headers: {},
                config,
              });
          }),
      })
      .then(mutation);
    if (reason === "session change") announceLifecycleChange("session");
    else screen.abort();
    expect(signal.aborted).toBe(true);
    finish();
    await expect(pending).rejects.toMatchObject({ code: "ERR_CANCELED" });
    expect(mutation).not.toHaveBeenCalled();
  },
);

test("a canceled session response cannot reconcile or erase a newer offline owner", async () => {
  const controller = new AbortController();
  const reconcile = vi
    .spyOn(vault, "reconcileOfflineOwner")
    .mockResolvedValue();
  const request = vi.spyOn(api, "get").mockImplementation(async () => {
    controller.abort();
    return { data: { username: "stale-account" } };
  });
  await expect(getSession(controller.signal)).rejects.toThrow();
  expect(reconcile).not.toHaveBeenCalled();
  request.mockRestore();
  reconcile.mockRestore();
});

test.each([
  ["residents/", 401, 1],
  ["residents/", 403, 0],
  ["session/", 401, 0],
  ["auth/login/", 401, 0],
])(
  "%s HTTP %s requests identity revalidation %s times",
  async (url, status, count) => {
    const listener = vi.fn();
    const stop = watchLifecycleChange("session", listener);
    await expect(
      api.get(url, {
        adapter: async (config) => {
          throw new AxiosError(
            "synthetic denial",
            undefined,
            config,
            undefined,
            { status, statusText: "Denied", data: {}, headers: {}, config },
          );
        },
      }),
    ).rejects.toThrow("synthetic denial");
    expect(listener).toHaveBeenCalledTimes(count);
    stop();
  },
);
