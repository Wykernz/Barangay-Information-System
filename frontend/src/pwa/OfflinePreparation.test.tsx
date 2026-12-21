// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { OfflinePreparation } from "./OfflineRecords";
import { getSession } from "../api";
import { loadResidents } from "../features/profiling/residentApi";
import {
  clearOfflineSnapshot,
  offlineSnapshotInfo,
  saveOfflineSnapshot,
} from "./offlineVault";

vi.mock("../api", () => ({ getSession: vi.fn() }));
vi.mock("../features/profiling/residentApi", () => ({
  loadResidents: vi.fn(),
}));
vi.mock("../features/profiling/householdApi", () => ({
  loadHouseholds: vi.fn().mockResolvedValue([]),
  loadHousingUnits: vi.fn().mockResolvedValue([]),
}));
vi.mock("./offlineRevisions", () => ({
  loadPreparedLocationRevisions: vi.fn().mockResolvedValue({}),
}));
vi.mock("./offlineVault", () => ({
  offlineSnapshotInfo: vi.fn(),
  saveOfflineSnapshot: vi.fn(),
  clearOfflineSnapshot: vi.fn(),
  validOfflinePin: (pin: string) => /^\d{8,16}$/.test(pin),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "hidden");
  Reflect.deleteProperty(window, "isSecureContext");
});

test("removing a copy needs explicit loss acknowledgement and handles storage failure", async () => {
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "synthetic",
    expiresAt: Date.now() + 60000,
  });
  vi.mocked(clearOfflineSnapshot).mockRejectedValue(
    new Error("storage unavailable"),
  );
  render(<OfflinePreparation />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Remove offline copy" }),
  );
  expect(clearOfflineSnapshot).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep offline copy" }));
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Remove offline copy" }));
  fireEvent.click(
    screen.getByRole("button", {
      name: "Remove copy and unsynchronized locations",
    }),
  );
  await screen.findByText("Offline copy could not be removed. Try again.");
  expect(screen.getByText(/Copy for synthetic/)).toBeTruthy();
});

test.each(["background", "unmount"])(
  "%s during preparation aborts reads and prevents snapshot creation",
  async (action) => {
    Object.defineProperty(window, "isSecureContext", {
      configurable: true,
      value: true,
    });
    vi.stubGlobal("crypto", { subtle: {} });
    vi.mocked(offlineSnapshotInfo).mockResolvedValue(null);
    vi.mocked(getSession).mockResolvedValue({
      managed: false,
      display_name: "synthetic",
      health_only: false,
      role: null,
      authorization_revision: null,
      password_change_required: false,
      username: "synthetic",
    });
    let finish!: (value: []) => void;
    vi.mocked(loadResidents).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(<OfflinePreparation />);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.change(screen.getByLabelText("Offline app PIN"), {
      target: { value: "12345678" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save offline copy" }));
    await waitFor(() => expect(loadResidents).toHaveBeenCalled());
    const signal = vi.mocked(loadResidents).mock.calls[0][0]!;
    if (action === "unmount") view.unmount();
    else {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: true,
      });
      fireEvent(document, new Event("visibilitychange"));
    }
    expect(signal.aborted).toBe(true);
    await act(async () => finish([]));
    expect(saveOfflineSnapshot).not.toHaveBeenCalled();
  },
);
