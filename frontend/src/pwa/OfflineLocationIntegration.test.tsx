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
  offlineSnapshotInfo,
  unlockOfflineSnapshot,
  queueLocationCommand,
} from "./offlineVault";

vi.mock("./offlineVault", () => ({
  offlineSnapshotInfo: vi.fn(),
  unlockOfflineSnapshot: vi.fn(),
  clearOfflineSnapshot: vi.fn(),
  queueLocationCommand: vi.fn(),
}));

const HOUSING_UNIT_ID = "00000000-0000-4000-8000-000000000002";

afterEach(() => {
  cleanup();

  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();

  Reflect.deleteProperty(document, "hidden");
  Reflect.deleteProperty(window, "isSecureContext");
  Reflect.deleteProperty(navigator, "geolocation");
});

async function openOfflineRecords() {
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "synthetic-staff",
    expiresAt: Date.now() + 100000,
  });

  vi.mocked(unlockOfflineSnapshot).mockResolvedValue({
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
  });

  vi.mocked(queueLocationCommand).mockResolvedValue(undefined);

  render(<OfflineRecords />);

  await screen.findByText(/Copy for synthetic-staff/);

  fireEvent.change(screen.getByLabelText("Offline app PIN"), {
    target: {
      value: "12345678",
    },
  });

  fireEvent.click(
    screen.getByRole("button", {
      name: "Unlock read-only copy",
    }),
  );

  await screen.findByRole("button", {
    name: "Propose one device position",
  });
}

function getPreview() {
  return screen.getByRole("region", {
    name: "Offline location preview",
  });
}

function enterCoordinates(latitude: string, longitude: string) {
  fireEvent.change(screen.getByLabelText("Latitude"), {
    target: {
      value: latitude,
    },
  });

  fireEvent.change(screen.getByLabelText("Longitude"), {
    target: {
      value: longitude,
    },
  });
}

function mockDevicePosition() {
  let deliver!: PositionCallback;

  Object.defineProperty(window, "isSecureContext", {
    configurable: true,
    value: true,
  });

  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (success: PositionCallback) => {
        deliver = success;
      },
    },
  });

  return async (latitude: number, longitude: number, accuracy: number) => {
    fireEvent.click(
      screen.getByRole("button", {
        name: "Propose one device position",
      }),
    );

    await act(async () => {
      deliver({
        coords: {
          latitude,
          longitude,
          accuracy,
        },
      } as GeolocationPosition);
    });
  };
}

test("offline capture initially displays an empty preview", async () => {
  await openOfflineRecords();

  const preview = within(getPreview());

  expect(preview.getByText(/Enter valid latitude and longitude/)).toBeTruthy();

  expect(preview.queryByRole("img")).toBeNull();

  expect(queueLocationCommand).not.toHaveBeenCalled();
});

test("manual coordinates display an unverified location", async () => {
  await openOfflineRecords();

  enterCoordinates("12.067200", "124.596300");

  const preview = within(getPreview());

  expect(
    preview.getByRole("img", {
      name: "Proposed house location",
    }),
  ).toBeTruthy();

  expect(preview.getByText("12.067200")).toBeTruthy();

  expect(preview.getByText("124.596300")).toBeTruthy();

  expect(
    preview.getByText("Unverified", {
      exact: true,
    }),
  ).toBeTruthy();

  expect(queueLocationCommand).not.toHaveBeenCalled();
});

test("device position displays coordinates and reported accuracy", async () => {
  const deliverPosition = mockDevicePosition();

  await openOfflineRecords();

  await deliverPosition(12.345678, 124.123456, 8.5);

  const preview = within(getPreview());

  expect(preview.getByText("12.345678")).toBeTruthy();

  expect(preview.getByText("124.123456")).toBeTruthy();

  expect(preview.getByText("±8.5 m")).toBeTruthy();

  expect(preview.getByTestId("location-accuracy-circle")).toBeTruthy();

  expect(queueLocationCommand).not.toHaveBeenCalled();
});

test("manual edits remove stale device accuracy from the preview", async () => {
  const deliverPosition = mockDevicePosition();

  await openOfflineRecords();

  await deliverPosition(12.345678, 124.123456, 8.5);

  fireEvent.change(screen.getByLabelText("Latitude"), {
    target: {
      value: "12.345679",
    },
  });

  const preview = within(getPreview());

  expect(preview.getByText("12.345679")).toBeTruthy();

  expect(preview.getByText("Unknown")).toBeTruthy();

  expect(preview.queryByTestId("location-accuracy-circle")).toBeNull();

  expect(queueLocationCommand).not.toHaveBeenCalled();
});

test("invalid coordinates remove the proposed location marker", async () => {
  await openOfflineRecords();

  enterCoordinates("12.1", "124.1");

  expect(within(getPreview()).getByRole("img")).toBeTruthy();

  enterCoordinates("91", "124.1");

  expect(within(getPreview()).queryByRole("img")).toBeNull();

  expect(queueLocationCommand).not.toHaveBeenCalled();
});

test("previewing a selected house does not automatically queue its location", async () => {
  await openOfflineRecords();

  fireEvent.change(screen.getByLabelText("Housing unit"), {
    target: {
      value: HOUSING_UNIT_ID,
    },
  });

  enterCoordinates("12.1", "124.1");

  fireEvent.change(screen.getByLabelText("Location source"), {
    target: {
      value: "Synthetic field observation",
    },
  });

  fireEvent.change(screen.getByLabelText("Accuracy in metres, if known"), {
    target: {
      value: "15",
    },
  });

  expect(within(getPreview()).getByRole("img")).toBeTruthy();

  expect(queueLocationCommand).not.toHaveBeenCalled();
});

test("locking the offline copy removes sensitive preview information", async () => {
  await openOfflineRecords();

  enterCoordinates("12.345678", "124.123456");

  expect(within(getPreview()).getByRole("img")).toBeTruthy();

  fireEvent.click(
    screen.getByRole("button", {
      name: "Lock copy",
    }),
  );

  expect(
    screen.queryByRole("region", {
      name: "Offline location preview",
    }),
  ).toBeNull();

  expect(screen.queryByText("12.345678")).toBeNull();

  expect(
    screen.getByRole("button", {
      name: "Unlock read-only copy",
    }),
  ).toBeTruthy();

  expect(queueLocationCommand).not.toHaveBeenCalled();
});

test("backgrounding removes sensitive preview information", async () => {
  await openOfflineRecords();

  enterCoordinates("12.345678", "124.123456");

  expect(within(getPreview()).getByRole("img")).toBeTruthy();

  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: true,
  });

  fireEvent(document, new Event("visibilitychange"));

  expect(
    screen.queryByRole("region", {
      name: "Offline location preview",
    }),
  ).toBeNull();

  expect(screen.queryByText("12.345678")).toBeNull();

  expect(queueLocationCommand).not.toHaveBeenCalled();
});
