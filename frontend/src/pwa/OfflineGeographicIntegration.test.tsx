// @vitest-environment jsdom

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import { OfflineRecords } from "./OfflineRecords";

import {
  offlineSnapshotInfo,
  unlockOfflineSnapshot,
  queueLocationCommand,
} from "./offlineVault";

import type { Position } from "../features/gis/api";

type MockMapProps = {
  latitude: string;
  longitude: string;
  accuracy: string;
  disabled?: boolean;
  onPosition: (position: Position) => void;
};

const state = vi.hoisted(() => ({
  mapProps: vi.fn(),
}));

vi.mock("./offlineVault", () => ({
  offlineSnapshotInfo: vi.fn(),
  unlockOfflineSnapshot: vi.fn(),
  clearOfflineSnapshot: vi.fn(),
  queueLocationCommand: vi.fn(),
}));

vi.mock("./OfflineGeographicMap", () => ({
  default: (props: MockMapProps) => {
    state.mapProps(props);

    return (
      <section aria-label="Offline geographic map">
        <button
          type="button"
          onClick={() =>
            props.onPosition({
              latitude: 12.0715,
              longitude: 124.5922,
            })
          }
        >
          Select synthetic map position
        </button>

        <p data-testid="map-latitude">{props.latitude}</p>

        <p data-testid="map-longitude">{props.longitude}</p>

        <p data-testid="map-accuracy">{props.accuracy}</p>
      </section>
    );
  },
}));

const HOUSING_UNIT_ID = "00000000-0000-4000-8000-000000000002";

beforeEach(() => {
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

  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: false,
  });
});

afterEach(() => {
  cleanup();

  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();

  Reflect.deleteProperty(document, "hidden");

  Reflect.deleteProperty(window, "isSecureContext");

  Reflect.deleteProperty(navigator, "geolocation");
});

function input(label: string): HTMLInputElement {
  return screen.getByLabelText(label) as HTMLInputElement;
}

function changeInput(label: string, value: string) {
  fireEvent.change(input(label), {
    target: { value },
  });
}

async function openOfflineRecords() {
  render(<OfflineRecords />);

  await screen.findByText(/Copy for synthetic-staff/);

  changeInput("Offline app PIN", "12345678");

  fireEvent.click(
    screen.getByRole("button", {
      name: "Unlock read-only copy",
    }),
  );

  await screen.findByRole("button", {
    name: "Open geographic map",
  });
}

async function openMap() {
  fireEvent.click(
    screen.getByRole("button", {
      name: "Open geographic map",
    }),
  );

  await screen.findByRole("region", {
    name: "Offline geographic map",
  });

  await screen.findByRole("button", {
    name: "Select synthetic map position",
  });
}

function selectMapPosition() {
  fireEvent.click(
    screen.getByRole("button", {
      name: "Select synthetic map position",
    }),
  );
}

function mockDevicePosition() {
  let deliver: PositionCallback | undefined;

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

  return {
    request() {
      fireEvent.click(
        screen.getByRole("button", {
          name: "Propose one device position",
        }),
      );
    },

    async deliver(latitude: number, longitude: number, accuracy: number) {
      if (!deliver) {
        throw new Error("No pending device position request.");
      }

      const callback = deliver;

      await act(async () => {
        callback({
          coords: {
            latitude,
            longitude,
            accuracy,
          },
        } as GeolocationPosition);
      });
    },
  };
}

function prepareQueueSubmission() {
  fireEvent.change(screen.getByLabelText("Housing unit"), {
    target: {
      value: HOUSING_UNIT_ID,
    },
  });

  changeInput("Location source", "Synthetic field observation");

  changeInput("Offline app PIN", "12345678");
}

function submitQueue() {
  fireEvent.click(
    screen.getByRole("button", {
      name: "Queue encrypted location",
    }),
  );
}

test("manual map selection updates both coordinate inputs", async () => {
  await openOfflineRecords();

  await openMap();

  selectMapPosition();

  expect(input("Latitude").value).toBe("12.071500");

  expect(input("Longitude").value).toBe("124.592200");

  expect(screen.getByTestId("map-latitude").textContent).toBe("12.071500");

  expect(screen.getByTestId("map-longitude").textContent).toBe("124.592200");

  expect(queueLocationCommand).not.toHaveBeenCalled();
});

test("manual map selection clears previous GPS accuracy and source", async () => {
  const gps = mockDevicePosition();

  await openOfflineRecords();

  gps.request();

  await gps.deliver(12.345678, 124.123456, 8.5);

  expect(Number(input("Accuracy in metres, if known").value)).toBe(8.5);

  expect(input("Location source").value).toBe("Browser device position");

  await openMap();

  selectMapPosition();

  expect(input("Accuracy in metres, if known").value).toBe("");

  expect(input("Location source").value).toBe("");

  expect(screen.getByTestId("map-accuracy").textContent).toBe("");

  expect(queueLocationCommand).not.toHaveBeenCalled();
});

test("a delayed GPS result cannot overwrite a manual map selection", async () => {
  const gps = mockDevicePosition();

  await openOfflineRecords();

  gps.request();

  await openMap();

  selectMapPosition();

  await gps.deliver(12.345678, 124.123456, 5);

  expect(input("Latitude").value).toBe("12.071500");

  expect(input("Longitude").value).toBe("124.592200");

  expect(input("Accuracy in metres, if known").value).toBe("");

  expect(queueLocationCommand).not.toHaveBeenCalled();
});

test("selecting a house and map position never queues automatically", async () => {
  await openOfflineRecords();

  fireEvent.change(screen.getByLabelText("Housing unit"), {
    target: {
      value: HOUSING_UNIT_ID,
    },
  });

  await openMap();

  selectMapPosition();

  changeInput("Location source", "Synthetic field observation");

  expect(queueLocationCommand).not.toHaveBeenCalled();
});

test("map selection cannot modify the draft during encryption", async () => {
  let finishQueue!: () => void;

  vi.mocked(queueLocationCommand).mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finishQueue = resolve;
      }),
  );

  await openOfflineRecords();

  changeInput("Latitude", "12.1");

  changeInput("Longitude", "124.1");

  await openMap();

  prepareQueueSubmission();

  submitQueue();

  await screen.findByRole("button", {
    name: "Encrypting location...",
  });

  expect(state.mapProps).toHaveBeenLastCalledWith(
    expect.objectContaining({
      disabled: true,
    }),
  );

  selectMapPosition();

  expect(input("Latitude").value).toBe("12.1");

  expect(input("Longitude").value).toBe("124.1");

  await act(async () => {
    finishQueue();
  });

  await screen.findByText(/Encrypted house location queued/);

  expect(queueLocationCommand).toHaveBeenCalledOnce();
});

test("locking removes the geographic map and coordinate preview", async () => {
  await openOfflineRecords();

  await openMap();

  selectMapPosition();

  fireEvent.click(
    screen.getByRole("button", {
      name: "Lock copy",
    }),
  );

  expect(
    screen.queryByRole("region", {
      name: "Offline geographic map",
    }),
  ).toBeNull();

  expect(
    screen.queryByRole("region", {
      name: "Offline location preview",
    }),
  ).toBeNull();

  expect(screen.queryByText("12.071500")).toBeNull();

  expect(queueLocationCommand).not.toHaveBeenCalled();
});

test("backgrounding removes the geographic map and sensitive coordinates", async () => {
  await openOfflineRecords();

  await openMap();

  selectMapPosition();

  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: true,
  });

  fireEvent(document, new Event("visibilitychange"));

  expect(
    screen.queryByRole("region", {
      name: "Offline geographic map",
    }),
  ).toBeNull();

  expect(
    screen.queryByRole("region", {
      name: "Offline location preview",
    }),
  ).toBeNull();

  expect(screen.queryByText("12.071500")).toBeNull();

  expect(queueLocationCommand).not.toHaveBeenCalled();
});

test("staff can explicitly queue a manually selected map position", async () => {
  await openOfflineRecords();

  await openMap();

  selectMapPosition();

  prepareQueueSubmission();

  expect(queueLocationCommand).not.toHaveBeenCalled();

  submitQueue();

  await waitFor(() => {
    expect(queueLocationCommand).toHaveBeenCalledOnce();
  });

  await screen.findByText(/Encrypted house location queued/);

  expect(screen.getByText("1 location(s) awaiting upload.")).toBeTruthy();

  expect(input("Offline app PIN").value).toBe("");
});
