// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { OfflineRecords } from "./OfflineRecords";
import { announceLifecycleChange } from "./lifecycle";
import {
  clearOfflineSnapshot,
  offlineSnapshotInfo,
  queueLocationCommand,
  unlockOfflineSnapshot,
} from "./offlineVault";

vi.mock("./offlineVault", () => ({
  offlineSnapshotInfo: vi.fn(),
  unlockOfflineSnapshot: vi.fn(),
  clearOfflineSnapshot: vi.fn(),
  queueLocationCommand: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Reflect.deleteProperty(document, "hidden");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "isSecureContext");
  Reflect.deleteProperty(navigator, "geolocation");
});

test("metadata loading does not claim that storage is empty", () => {
  vi.mocked(offlineSnapshotInfo).mockReturnValue(new Promise(() => {}));
  render(<OfflineRecords field />);
  expect(
    screen.queryByText("No current offline copy is available."),
  ).toBeNull();
  expect(screen.getByText("Checking prepared offline copy...")).toBeTruthy();
});

test("an older metadata read cannot hide a newly prepared copy", async () => {
  let finish!: (value: null) => void;
  vi.mocked(offlineSnapshotInfo)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValue({
      owner: "synthetic-staff",
      expiresAt: Date.now() + 100000,
    });
  render(<OfflineRecords field />);
  act(() => announceLifecycleChange("offline-copy"));
  await screen.findByLabelText("Offline app PIN");
  await act(async () => finish(null));
  expect(screen.getByLabelText("Offline app PIN")).toBeTruthy();
});

test("foreground return retries metadata after a temporary storage failure", async () => {
  vi.mocked(offlineSnapshotInfo)
    .mockRejectedValueOnce(new Error("temporary"))
    .mockResolvedValue({
      owner: "synthetic-staff",
      expiresAt: Date.now() + 100000,
    });
  render(<OfflineRecords field />);
  await screen.findByText("Offline storage is unavailable.");
  fireEvent(document, new Event("visibilitychange"));
  expect(await screen.findByLabelText("Offline app PIN")).toBeTruthy();
});

test("one offline device reading is only an unsaved draft until staff queues it", async () => {
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "synthetic-staff",
    expiresAt: Date.now() + 100000,
  });
  vi.mocked(unlockOfflineSnapshot).mockResolvedValue({
    residents: [],
    households: [],
    housingUnits: [
      { id: "00000000-0000-4000-8000-000000000002", personId: "HU-SYNTHETIC" },
    ],
    housingRevisionIds: {
      "00000000-0000-4000-8000-000000000002":
        "00000000-0000-4000-8000-000000000006",
    },
    housingRevisionStatus: "available",
  });
  vi.mocked(queueLocationCommand).mockResolvedValue(undefined);
  Object.defineProperty(window, "isSecureContext", {
    configurable: true,
    value: true,
  });
  let deliver!: PositionCallback;
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (success: PositionCallback) => {
        deliver = success;
      },
    },
  });
  vi.stubGlobal("crypto", {
    randomUUID: () => "00000000-0000-4000-8000-000000000001",
  });
  render(<OfflineRecords />);
  await screen.findByText(/Copy for synthetic-staff/);
  fireEvent.change(screen.getByLabelText("Offline app PIN"), {
    target: { value: "12345678" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Unlock read-only copy" }),
  );
  await screen.findByRole("button", { name: "Propose one device position" });
  fireEvent.click(
    screen.getByRole("button", { name: "Propose one device position" }),
  );
  deliver({
    coords: { latitude: 12.345678, longitude: 124.123456, accuracy: 8.5 },
  } as GeolocationPosition);
  expect(await screen.findByDisplayValue("12.345678")).toBeTruthy();
  expect(screen.getByDisplayValue("124.123456")).toBeTruthy();
  expect(screen.getByDisplayValue("8.50")).toBeTruthy();
  expect(queueLocationCommand).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Housing unit"), {
    target: { value: "00000000-0000-4000-8000-000000000002" },
  });
  fireEvent.change(screen.getByLabelText("Offline app PIN"), {
    target: { value: "12345678" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Queue encrypted location" }),
  );
  await waitFor(() =>
    expect(queueLocationCommand).toHaveBeenCalledWith(
      "12345678",
      expect.objectContaining({
        housing_unit: "00000000-0000-4000-8000-000000000002",
        expected_location: "00000000-0000-4000-8000-000000000006",
        coordinates: [124.123456, 12.345678],
        collection_method: "Offline browser device position",
        accuracy_m: "8.50",
      }),
    ),
  );
  fireEvent.change(screen.getByLabelText("Latitude"), {
    target: { value: "12.345679" },
  });
  expect(
    (screen.getByLabelText("Accuracy in metres, if known") as HTMLInputElement)
      .value,
  ).toBe("");
  expect(
    (screen.getByLabelText("Location source") as HTMLInputElement).value,
  ).toBe("");
  expect(screen.getByText(/Coordinates changed manually/)).toBeTruthy();
});

test("a late device callback after backgrounding cannot change the offline draft", async () => {
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "synthetic-staff",
    expiresAt: Date.now() + 100000,
  });
  vi.mocked(unlockOfflineSnapshot).mockResolvedValue({
    residents: [],
    households: [],
    housingUnits: [],
  });
  Object.defineProperty(window, "isSecureContext", {
    configurable: true,
    value: true,
  });
  let deliver!: PositionCallback;
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (success: PositionCallback) => {
        deliver = success;
      },
    },
  });
  render(<OfflineRecords />);
  await screen.findByText(/Copy for synthetic-staff/);
  fireEvent.change(screen.getByLabelText("Offline app PIN"), {
    target: { value: "12345678" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Unlock read-only copy" }),
  );
  await screen.findByRole("button", { name: "Propose one device position" });
  fireEvent.click(
    screen.getByRole("button", { name: "Propose one device position" }),
  );
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: true,
  });
  fireEvent(document, new Event("visibilitychange"));
  deliver({
    coords: { latitude: 12.345678, longitude: 124.123456, accuracy: 8.5 },
  } as GeolocationPosition);
  expect(screen.queryByDisplayValue("12.345678")).toBeNull();
  expect(queueLocationCommand).not.toHaveBeenCalled();
});

test("invalid and denied offline GPS readings do not fill coordinates", async () => {
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "synthetic-staff",
    expiresAt: Date.now() + 100000,
  });
  vi.mocked(unlockOfflineSnapshot).mockResolvedValue({
    residents: [],
    households: [],
    housingUnits: [],
  });
  Object.defineProperty(window, "isSecureContext", {
    configurable: true,
    value: true,
  });
  let deliver!: PositionCallback;
  let fail!: PositionErrorCallback;
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (
        success: PositionCallback,
        error: PositionErrorCallback,
      ) => {
        deliver = success;
        fail = error;
      },
    },
  });
  render(<OfflineRecords />);
  await screen.findByText(/Copy for synthetic-staff/);
  fireEvent.change(screen.getByLabelText("Offline app PIN"), {
    target: { value: "12345678" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Unlock read-only copy" }),
  );
  const button = await screen.findByRole("button", {
    name: "Propose one device position",
  });
  fireEvent.click(button);
  deliver({
    coords: { latitude: 91, longitude: 124.1, accuracy: -1 },
  } as GeolocationPosition);
  expect(await screen.findByText(/Device position was invalid/)).toBeTruthy();
  expect((screen.getByLabelText("Latitude") as HTMLInputElement).value).toBe(
    "",
  );
  fireEvent.click(button);
  fail({ code: 1 } as GeolocationPositionError);
  expect(
    await screen.findByText(/Location permission was denied/),
  ).toBeTruthy();
  expect(queueLocationCommand).not.toHaveBeenCalled();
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
  vi.mocked(offlineSnapshotInfo).mockResolvedValue(null);
  fireEvent(document, new Event("visibilitychange"));
  await screen.findByText("No current offline copy is available.");
  expect(clearOfflineSnapshot).not.toHaveBeenCalled();
  expect(
    screen.getByText("No current offline copy is available."),
  ).toBeTruthy();
});

test("an expired view cannot delete a newer copy prepared in another tab", async () => {
  const expiresAt = Date.now() + 100000;
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "synthetic-staff",
    expiresAt,
  });
  render(<OfflineRecords />);
  await screen.findByText(/Copy for synthetic-staff/);
  vi.spyOn(Date, "now").mockReturnValue(expiresAt);
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "new-synthetic-staff",
    expiresAt: expiresAt + 60000,
  });
  fireEvent(document, new Event("visibilitychange"));
  await screen.findByText(/Copy for new-synthetic-staff/);
  expect(clearOfflineSnapshot).not.toHaveBeenCalled();
});

test("a removed copy disappears from the PIN screen immediately", async () => {
  vi.mocked(offlineSnapshotInfo)
    .mockResolvedValueOnce({
      owner: "synthetic-staff",
      expiresAt: Date.now() + 100000,
    })
    .mockResolvedValueOnce(null);
  vi.mocked(unlockOfflineSnapshot).mockRejectedValue(
    new Error("Offline copy removed after five failed unlock attempts."),
  );
  render(<OfflineRecords />);
  await screen.findByText(/Copy for synthetic-staff/);
  fireEvent.change(screen.getByLabelText("Offline app PIN"), {
    target: { value: "87654321" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Unlock read-only copy" }),
  );
  await screen.findByText("No current offline copy is available.");
  expect(
    screen.queryByRole("button", { name: "Unlock read-only copy" }),
  ).toBeNull();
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
    expect(
      screen
        .getByRole("button", { name: "Unlock read-only copy" })
        .hasAttribute("disabled"),
    ).toBe(false),
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText("Synthetic Resident")).toBeNull();
});

test.each(["local removal", "another tab removal", "session change"])(
  "%s locks an already decrypted view",
  async (source) => {
    vi.mocked(offlineSnapshotInfo).mockResolvedValue({
      owner: "synthetic-staff",
      expiresAt: Date.now() + 60000,
    });
    vi.mocked(unlockOfflineSnapshot).mockResolvedValue({
      residents: [{ id: "r", name: "Synthetic Private Resident" }],
      households: [],
    });
    render(<OfflineRecords />);
    await screen.findByText(/Copy for synthetic-staff/);
    fireEvent.change(screen.getByLabelText("Offline app PIN"), {
      target: { value: "12345678" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Unlock read-only copy" }),
    );
    await screen.findByText("Synthetic Private Resident");
    vi.mocked(offlineSnapshotInfo).mockResolvedValue(null);
    act(() => {
      if (source === "another tab removal")
        window.dispatchEvent(
          new StorageEvent("storage", { key: "bims-lifecycle-offline-copy" }),
        );
      else
        announceLifecycleChange(
          source === "session change" ? "session" : "offline-copy",
        );
    });
    expect(screen.queryByText("Synthetic Private Resident")).toBeNull();
    expect(screen.queryByRole("button", { name: "Lock copy" })).toBeNull();
  },
);
