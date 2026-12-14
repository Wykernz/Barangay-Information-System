// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { announceLifecycleChange, watchLifecycleChange } from "./lifecycle";

test("local and cross-tab signals notify only the matching lifecycle subscriber", () => {
  const listener = vi.fn();
  const stop = watchLifecycleChange("offline-copy", listener);
  announceLifecycleChange("session");
  expect(listener).not.toHaveBeenCalled();
  announceLifecycleChange("offline-copy");
  expect(listener).toHaveBeenCalledTimes(1);
  window.dispatchEvent(
    new StorageEvent("storage", {
      key: "bims-lifecycle-offline-copy",
      newValue: "opaque-nonce",
    }),
  );
  expect(listener).toHaveBeenCalledTimes(2);
  stop();
  announceLifecycleChange("offline-copy");
  expect(listener).toHaveBeenCalledTimes(2);
});

test("browser storage denial does not prevent local locking", () => {
  const storage = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new Error("denied");
    });
  const listener = vi.fn();
  const stop = watchLifecycleChange("offline-copy", listener);
  expect(() => announceLifecycleChange("offline-copy")).not.toThrow();
  expect(listener).toHaveBeenCalledOnce();
  stop();
  storage.mockRestore();
});
