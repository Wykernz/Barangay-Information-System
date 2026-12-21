// @vitest-environment jsdom
import { AxiosError, type AxiosResponse } from "axios";
import { expect, test, vi } from "vitest";
import { api, getSession } from "./api";
import * as vault from "./pwa/offlineVault";
import { announceLifecycleChange, watchLifecycleChange } from "./pwa/lifecycle";

const legacySession = {
  username: "synthetic-legacy",
  display_name: "Synthetic Legacy",
  managed: false,
  health_only: false,
  role: null,
  authorization_revision: null,
  password_change_required: false,
};

test.each([
  { ...legacySession, managed: undefined },
  { ...legacySession, managed: "false" },
  { ...legacySession, role: "barangay_staff" },
  { ...legacySession, authorization_revision: "1" },
  { ...legacySession, managed: true, authorization_revision: 1 },
  { ...legacySession, managed: true, authorization_revision: "01" },
  { ...legacySession, managed: true, authorization_revision: "1\n" },
  {
    ...legacySession,
    managed: true,
    authorization_revision: "9223372036854775808",
  },
  {
    ...legacySession,
    managed: true,
    health_only: true,
    authorization_revision: "1",
  },
])(
  "malformed or contradictory managed contract purges the offline owner",
  async (data) => {
    const reconcile = vi
      .spyOn(vault, "reconcileOfflineOwner")
      .mockResolvedValue();
    const request = vi.spyOn(api, "get").mockResolvedValue({ data });
    await expect(getSession()).rejects.toMatchObject({
      name: "SessionContractError",
    });
    expect(reconcile).toHaveBeenCalledWith(null, expect.any(AbortSignal));
    request.mockRestore();
    reconcile.mockRestore();
  },
);

test("managed NULL role never becomes an offline owner", async () => {
  const reconcile = vi
    .spyOn(vault, "reconcileOfflineOwner")
    .mockResolvedValue();
  const request = vi.spyOn(api, "get").mockResolvedValue({
    data: { ...legacySession, managed: true, authorization_revision: "1" },
  });
  expect((await getSession())?.managed).toBe(true);
  expect(reconcile).toHaveBeenCalledWith(null, expect.any(AbortSignal));
  request.mockRestore();
  reconcile.mockRestore();
});

test("an older successful legacy response cannot restore an owner after a newer managed response", async () => {
  const reconcile = vi
    .spyOn(vault, "reconcileOfflineOwner")
    .mockResolvedValue();
  let finish!: (value: { data: typeof legacySession }) => void;
  const request = vi
    .spyOn(api, "get")
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({
      data: { ...legacySession, managed: true, authorization_revision: "2" },
    });
  const old = getSession();
  const rejected = expect(old).rejects.toThrow();
  await getSession();
  finish({ data: legacySession });
  await rejected;
  expect(reconcile).toHaveBeenCalledTimes(1);
  expect(reconcile).toHaveBeenCalledWith(null, expect.any(AbortSignal));
  request.mockRestore();
  reconcile.mockRestore();
});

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
