// @vitest-environment jsdom

import { afterEach, expect, test, vi } from "vitest";

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";

import { OfflineRecords } from "./OfflineRecords";

import {
  clearOfflineSnapshot,
  offlineSnapshotInfo,
  unlockOfflineSnapshot,
  queueLocationCommand,
  type OfflineSnapshot,
} from "./offlineVault";

vi.mock("./offlineVault", () => ({
  offlineSnapshotInfo: vi.fn(),
  unlockOfflineSnapshot: vi.fn(),
  clearOfflineSnapshot: vi.fn(),
  queueLocationCommand: vi.fn(),
}));

const HOUSING_UNIT_ID = "00000000-0000-4000-8000-000000000002";

const OPERATION_ID = "00000000-0000-4000-8000-000000000003";

const PIN = "12345678";

function createSnapshot(): OfflineSnapshot {
  return {
    residents: [],
    households: [],
    housingUnits: [
      {
        id: HOUSING_UNIT_ID,
        personId: "HU-SYNTHETIC",
      },
    ],
    housingRevisionIds: {},
    housingRevisionStatus: "available",
  };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;

  let reject!: (reason?: unknown) => void;

  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return {
    promise,
    resolve,
    reject,
  };
}

afterEach(() => {
  cleanup();

  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();

  Reflect.deleteProperty(document, "hidden");
});

async function unlockCopy() {
  const button = await screen.findByRole("button", {
    name: "Unlock read-only copy",
  });

  fireEvent.change(screen.getByLabelText("Offline app PIN"), {
    target: {
      value: PIN,
    },
  });

  fireEvent.click(button);

  await screen.findByRole("button", {
    name: "Lock copy",
  });
}

async function openOfflineRecords(expiresAt = Date.now() + 100000) {
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "synthetic-staff",
    expiresAt,
  });

  vi.mocked(unlockOfflineSnapshot).mockResolvedValue(createSnapshot());

  vi.mocked(clearOfflineSnapshot).mockResolvedValue(undefined);

  vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(OPERATION_ID);

  render(<OfflineRecords />);

  await unlockCopy();
}

function captureSection() {
  return within(
    screen.getByRole("region", {
      name: "Offline house location",
    }),
  );
}

function prepareLocation() {
  const capture = captureSection();

  fireEvent.change(capture.getByLabelText("Housing unit"), {
    target: {
      value: HOUSING_UNIT_ID,
    },
  });

  fireEvent.change(capture.getByLabelText("Latitude"), {
    target: {
      value: "12.345678",
    },
  });

  fireEvent.change(capture.getByLabelText("Longitude"), {
    target: {
      value: "124.123456",
    },
  });

  fireEvent.change(capture.getByLabelText("Location source"), {
    target: {
      value: "Synthetic field observation",
    },
  });

  fireEvent.change(capture.getByLabelText("Accuracy in metres, if known"), {
    target: {
      value: "8.5",
    },
  });

  fireEvent.change(capture.getByLabelText("Offline app PIN"), {
    target: {
      value: PIN,
    },
  });

  return capture.getByRole("button", {
    name: "Queue encrypted location",
  });
}

function startPendingQueue() {
  const pending = deferred<void>();

  vi.mocked(queueLocationCommand).mockReturnValueOnce(pending.promise);

  fireEvent.click(prepareLocation());

  expect(queueLocationCommand).toHaveBeenCalledTimes(1);

  return pending;
}

function expectRecordsHidden() {
  expect(
    screen.queryByRole("button", {
      name: "Lock copy",
    }),
  ).toBeNull();

  expect(
    screen.queryByRole("region", {
      name: "Offline house location",
    }),
  ).toBeNull();

  expect(
    screen.queryByRole("region", {
      name: "Offline location preview",
    }),
  ).toBeNull();

  expect(
    screen.queryByRole("heading", {
      name: "Residents (0)",
    }),
  ).toBeNull();

  expect(
    screen.queryByRole("heading", {
      name: "Households (0)",
    }),
  ).toBeNull();
}

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: hidden,
  });

  fireEvent(document, new Event("visibilitychange"));
}

test("delayed queue completion cannot restore manually locked records", async () => {
  await openOfflineRecords();

  const pending = startPendingQueue();

  fireEvent.click(
    screen.getByRole("button", {
      name: "Lock copy",
    }),
  );

  expectRecordsHidden();

  await act(async () => {
    pending.resolve(undefined);
  });

  expectRecordsHidden();

  expect(
    screen.getByRole("button", {
      name: "Unlock read-only copy",
    }),
  ).toBeTruthy();

  expect(clearOfflineSnapshot).not.toHaveBeenCalled();
});

test("delayed queue completion cannot restore backgrounded records", async () => {
  await openOfflineRecords();

  const pending = startPendingQueue();

  setDocumentHidden(true);

  expectRecordsHidden();

  await act(async () => {
    pending.resolve(undefined);
  });

  setDocumentHidden(false);

  expectRecordsHidden();

  expect(
    screen.getByRole("button", {
      name: "Unlock read-only copy",
    }),
  ).toBeTruthy();
});

test("expired records cannot be restored by delayed queue completion", async () => {
  const startedAt = Date.now();

  await openOfflineRecords(startedAt + 100000);

  const pending = startPendingQueue();

  vi.spyOn(Date, "now").mockReturnValue(startedAt + 100001);
  vi.mocked(offlineSnapshotInfo).mockResolvedValue(null);

  setDocumentHidden(false);

  expectRecordsHidden();

  await act(async () => {
    pending.resolve(undefined);
  });

  expectRecordsHidden();

  expect(clearOfflineSnapshot).not.toHaveBeenCalled();

  expect(
    screen.getByText("No current offline copy is available."),
  ).toBeTruthy();
});

test("an older queue callback cannot overwrite a newly unlocked session", async () => {
  await openOfflineRecords();

  const pending = startPendingQueue();

  fireEvent.click(
    screen.getByRole("button", {
      name: "Lock copy",
    }),
  );

  vi.mocked(unlockOfflineSnapshot).mockResolvedValueOnce({
    ...createSnapshot(),
    residents: [
      {
        id: "synthetic-resident",
        personId: "SYNTHETIC-001",
        name: "New session resident",
        purok: "Synthetic",
        status: "Active",
      },
    ],
  });

  await unlockCopy();

  expect(screen.getByText("New session resident")).toBeTruthy();

  await act(async () => {
    pending.resolve(undefined);
  });

  expect(screen.getByText("New session resident")).toBeTruthy();

  expect(screen.queryByText("1 location(s) awaiting upload.")).toBeNull();

  expect(
    screen.getByRole("button", {
      name: "Lock copy",
    }),
  ).toBeTruthy();
});

test("failed queue operations cannot reveal locked records or stale errors", async () => {
  await openOfflineRecords();

  const pending = startPendingQueue();

  fireEvent.click(
    screen.getByRole("button", {
      name: "Lock copy",
    }),
  );

  await act(async () => {
    pending.reject(new Error("Synthetic storage failure"));
  });

  expectRecordsHidden();

  expect(screen.queryByText("Synthetic storage failure")).toBeNull();

  expect(
    screen.getByRole("button", {
      name: "Unlock read-only copy",
    }),
  ).toBeTruthy();
});

test("repeated submissions do not create duplicate queue operations", async () => {
  await openOfflineRecords();

  const pending = deferred<void>();

  vi.mocked(queueLocationCommand).mockReturnValueOnce(pending.promise);

  const button = prepareLocation();

  const form = button.closest("form");

  expect(form).not.toBeNull();

  act(() => {
    fireEvent.submit(form!);
    fireEvent.submit(form!);
    fireEvent.submit(form!);
  });

  expect(queueLocationCommand).toHaveBeenCalledTimes(1);

  expect(
    screen.getByRole("button", {
      name: "Encrypting location...",
    }),
  ).toHaveProperty("disabled", true);

  await act(async () => {
    pending.resolve(undefined);
  });

  expect(screen.getByText("1 location(s) awaiting upload.")).toBeTruthy();

  expect(queueLocationCommand).toHaveBeenCalledTimes(1);
});

test("a failed queue operation releases the submission guard for retry", async () => {
  await openOfflineRecords();

  const pending = startPendingQueue();

  await act(async () => {
    pending.reject(new Error("Synthetic storage failure"));
  });

  expect(screen.getByText("Synthetic storage failure")).toBeTruthy();

  expect(
    screen.getByRole("button", {
      name: "Queue encrypted location",
    }),
  ).toHaveProperty("disabled", false);

  vi.mocked(queueLocationCommand).mockResolvedValueOnce(undefined);

  fireEvent.click(prepareLocation());

  await screen.findByText("1 location(s) awaiting upload.");

  expect(queueLocationCommand).toHaveBeenCalledTimes(2);
});

test("a persisted command is visible after a subsequent authorized unlock", async () => {
  await openOfflineRecords();

  const pending = startPendingQueue();

  const command = vi.mocked(queueLocationCommand).mock.calls[0][1];

  fireEvent.click(
    screen.getByRole("button", {
      name: "Lock copy",
    }),
  );

  await act(async () => {
    pending.resolve(undefined);
  });

  expectRecordsHidden();

  vi.mocked(unlockOfflineSnapshot).mockResolvedValueOnce({
    ...createSnapshot(),
    queuedLocations: [command],
  });

  await unlockCopy();

  expect(screen.getByText("1 location(s) awaiting upload.")).toBeTruthy();

  expect(clearOfflineSnapshot).not.toHaveBeenCalled();
});
