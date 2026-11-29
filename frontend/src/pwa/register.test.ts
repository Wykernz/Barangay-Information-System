import { afterEach, expect, test, vi } from "vitest";
import { watchShell } from "./register";
afterEach(() => vi.unstubAllGlobals());
test("does not register a worker during development", () => {
  const report = vi.fn();
  watchShell(report, false).dispose();
  expect(report).toHaveBeenCalledExactlyOnceWith("development");
});
test("requires secure context without changing access policy", () => {
  vi.stubGlobal("window", { isSecureContext: false });
  const report = vi.fn();
  watchShell(report, true).dispose();
  expect(report).toHaveBeenCalledExactlyOnceWith("unsupported");
});
test("waiting updates are announced without forced activation, reload or storage clearing", async () => {
  vi.stubGlobal("window", {
    isSecureContext: true,
    location: { reload: vi.fn() },
  });
  const postMessage = vi.fn();
  const registration = {
    waiting: { postMessage },
    active: {},
    installing: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    update: vi.fn().mockResolvedValue(undefined),
  };
  const register = vi.fn().mockResolvedValue(registration);
  vi.stubGlobal("navigator", { serviceWorker: { register, controller: {} } });
  const report = vi.fn();
  const watcher = watchShell(report, true);
  await vi.waitFor(() => expect(report).toHaveBeenLastCalledWith("update"));
  expect(register).toHaveBeenCalledWith("/sw.js", {
    scope: "/",
    updateViaCache: "none",
  });
  await watcher.check();
  expect(postMessage).not.toHaveBeenCalled();
  expect(window.location.reload).not.toHaveBeenCalled();
  watcher.dispose();
  expect(registration.removeEventListener).toHaveBeenCalled();
});
test("failed installation is visible and registration callbacks stop after unmount", async () => {
  vi.stubGlobal("window", { isSecureContext: true });
  vi.stubGlobal("navigator", {
    serviceWorker: {
      register: vi.fn().mockRejectedValue(new Error("offline")),
    },
  });
  const report = vi.fn();
  const watcher = watchShell(report, true);
  await vi.waitFor(() => expect(report).toHaveBeenLastCalledWith("failed"));
  watcher.dispose();
});
