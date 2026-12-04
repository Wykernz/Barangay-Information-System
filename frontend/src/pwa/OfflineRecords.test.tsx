// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { OfflineRecords } from "./OfflineRecords";
import {
  clearOfflineSnapshot,
  offlineSnapshotInfo,
  unlockOfflineSnapshot,
} from "./offlineVault";

vi.mock("./offlineVault", () => ({
  offlineSnapshotInfo: vi.fn(),
  unlockOfflineSnapshot: vi.fn(),
  clearOfflineSnapshot: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Reflect.deleteProperty(document, "hidden");
  vi.restoreAllMocks();
});

test("returning to an expired copy removes it immediately", async () => {
  const expiresAt = Date.now() + 100000;
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "synthetic-staff",
    expiresAt,
  });
  render(<OfflineRecords />);
  await screen.findByText(/Copy for synthetic-staff/);
  vi.spyOn(Date, "now").mockReturnValue(expiresAt);
  fireEvent(document, new Event("visibilitychange"));
  await waitFor(() => expect(clearOfflineSnapshot).toHaveBeenCalledOnce());
  expect(
    screen.getByText("No current offline copy is available."),
  ).toBeTruthy();
});

test("backgrounding during PIN work prevents a later reveal", async () => {
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "synthetic-staff",
    expiresAt: Date.now() + 100000,
  });
  let finish!: (value: {
    residents: { id: string; name: string }[];
    households: [];
  }) => void;
  vi.mocked(unlockOfflineSnapshot).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }) as never,
  );
  let hidden = false;
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  render(<OfflineRecords />);
  await screen.findByText(/Copy for synthetic-staff/);
  fireEvent.change(screen.getByLabelText("Offline app PIN"), {
    target: { value: "12345678" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Unlock read-only copy" }),
  );
  hidden = true;
  fireEvent(document, new Event("visibilitychange"));
  hidden = false;
  fireEvent(document, new Event("visibilitychange"));
  finish({
    residents: [{ id: "synthetic-r", name: "Synthetic Resident" }],
    households: [],
  });
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toMatch(/backgrounded/),
  );
  expect(screen.queryByText("Synthetic Resident")).toBeNull();
});
