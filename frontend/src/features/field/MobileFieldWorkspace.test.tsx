// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import MobileFieldWorkspace from "./MobileFieldWorkspace";
import {
  loadPropertyData,
  loadCurrentPropertyLocation,
  savePropertyLocation,
  type PropertyData,
} from "../gis/properties";
import { checkServer } from "../../pwa/connection";
import {
  queueLocationCommand,
  unlockOfflineSnapshot,
} from "../../pwa/offlineVault";

vi.mock("../gis/properties", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../gis/properties")>()),
  loadPropertyData: vi.fn(),
  loadCurrentPropertyLocation: vi.fn(),
  savePropertyLocation: vi.fn(),
}));
vi.mock("../../pwa/connection", () => ({ checkServer: vi.fn() }));
vi.mock("../../pwa/offlineVault", () => ({
  offlineSnapshotInfo: vi.fn(async () => ({
    owner: "synthetic-staff",
    expiresAt: Date.now() + 600000,
  })),
  unlockOfflineSnapshot: vi.fn(),
  queueLocationCommand: vi.fn(),
  clearOfflineSnapshot: vi.fn(),
}));
vi.mock("./FieldWorkspace", () => ({
  LocationSync: () => (
    <p>Existing protected synchronization and conflict review</p>
  ),
}));
vi.mock("../gis/GeographicMap", () => ({
  default: (props: {
    editing: boolean;
    onPosition: (value: { latitude: number; longitude: number }) => void;
    onTileError: () => void;
  }) => (
    <div aria-label="Mock field map">
      <button
        disabled={!props.editing}
        onClick={() => props.onPosition({ latitude: 12.1, longitude: 124.5 })}
      >
        Place synthetic test pin
      </button>
      <button onClick={props.onTileError}>Simulate tile failure</button>
    </div>
  ),
}));

const id = "00000000-0000-4000-8000-000000000004";
const revision = "00000000-0000-4000-8000-000000000006";
const unit = {
  id,
  reference: "HU-SYNTHETIC",
  label: "Synthetic field house",
  house_number: "S-4",
  property_type: "OTHER",
  address_text: "Synthetic only",
  is_active: true,
};
const fixture: PropertyData = {
  configuration: {
    center: [12, 124],
    zoom: 16,
    gis_enabled: true,
    can_edit: true,
    can_edit_properties: true,
    boundary_url: "/maps/test.geojson",
    providers: [],
  },
  units: [unit],
  households: [],
  locations: [
    {
      id: revision,
      housing_unit: id,
      geometry: { type: "Point", coordinates: [124, 12] },
      source: "Synthetic",
      accuracy_m: "5",
      verification_status: "unverified",
      superseded_by: null,
      created_at: "2026-12-01",
      verified_at: null,
    },
  ],
  locationError: false,
};
beforeEach(() => {
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    get: () => ({ getCurrentPosition: vi.fn() }),
  });
  vi.mocked(loadPropertyData).mockResolvedValue(fixture);
  vi.mocked(checkServer).mockResolvedValue("reachable");
  vi.mocked(savePropertyLocation).mockResolvedValue({
    ...fixture.locations![0],
    id: revision,
  });
  vi.mocked(unlockOfflineSnapshot).mockResolvedValue({
    residents: [],
    households: [],
    housingUnits: [{ id, personId: "HU-SYNTHETIC" }],
    housingRevisionIds: { [id]: revision },
    queuedLocations: [],
  });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
  vi.stubGlobal("isSecureContext", true);
  vi.spyOn(navigator, "geolocation", "get").mockReturnValue({
    getCurrentPosition: vi.fn((success) =>
      success({
        coords: { latitude: 12.2, longitude: 124.6, accuracy: 8.5 },
      } as GeolocationPosition),
    ),
  } as unknown as Geolocation);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "geolocation");
  Reflect.deleteProperty(document, "hidden");
});
function page(offline = false, path = "/field/map") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <MobileFieldWorkspace offline={offline} />
    </MemoryRouter>,
  );
}
async function choose() {
  fireEvent.click(screen.getByRole("button", { name: "Choose" }));
  fireEvent.click(await screen.findByRole("button", { name: /HU-SYNTHETIC/ }));
}
async function unlock() {
  fireEvent.change(await screen.findByLabelText("Offline app PIN"), {
    target: { value: "12345678" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Unlock field copy" }));
  await screen.findByRole("button", { name: "Choose" });
}

test("map is the initial screen; property selection exposes capture without a statistics dashboard", async () => {
  page();
  await choose();
  expect(screen.getByRole("heading", { name: "HU-SYNTHETIC" })).toBeTruthy();
  expect(screen.getByText(/Recorded accuracy 5 m/)).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Set location manually" }),
  ).toBeTruthy();
  expect(screen.queryByText("Physical properties")).toBeNull();
  expect(
    screen.getByRole("navigation", { name: "Field tabs" }).children,
  ).toHaveLength(4);
});
test("successful GPS is an unsaved draft with accuracy; only reviewed explicit save writes", async () => {
  page();
  await choose();
  fireEvent.click(
    screen.getAllByRole("button", { name: "Capture GPS location" })[1],
  );
  expect(await screen.findByText(/Accuracy ±8.50 m/)).toBeTruthy();
  expect(savePropertyLocation).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Review location" }));
  expect((screen.getByLabelText("Latitude") as HTMLInputElement).value).toBe(
    "12.200000",
  );
  fireEvent.click(screen.getByRole("button", { name: "Save location" }));
  await waitFor(() =>
    expect(savePropertyLocation).toHaveBeenCalledWith(
      expect.objectContaining({ id, currentRevisionId: revision }),
      { latitude: 12.2, longitude: 124.6 },
      "Browser device position",
      "8.50",
      "browser device position",
      expect.any(String),
    ),
  );
  expect(
    await screen.findByText(/Uploaded to database \/ Unverified/),
  ).toBeTruthy();
});
test("GPS denial keeps the draft empty and offers manual capture", async () => {
  vi.spyOn(navigator, "geolocation", "get").mockReturnValue({
    getCurrentPosition: (
      _success: unknown,
      failure: (value: { code: number }) => void,
    ) => failure({ code: 1 }),
  } as unknown as Geolocation);
  page();
  await choose();
  fireEvent.click(
    screen.getAllByRole("button", { name: "Capture GPS location" })[1],
  );
  expect(
    await screen.findByText(/Location permission was denied/),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Review location" })).toBeNull();
});
test("manual map selection clears device accuracy and requires source review", async () => {
  page();
  await choose();
  fireEvent.click(
    screen.getAllByRole("button", { name: "Capture GPS location" })[1],
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Set location manually" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Place synthetic test pin" }),
  );
  expect(
    (screen.getByLabelText("Location source") as HTMLInputElement).value,
  ).toBe("");
  expect(
    screen.getByText("Reported accuracy: Unknown / Unverified"),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Review location" }));
  expect(
    (screen.getByRole("button", { name: "Save location" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
});
test("tiles and server failure remain concise while map/manual fallback is accessible", async () => {
  vi.mocked(checkServer).mockResolvedValue("unavailable");
  page();
  expect(await screen.findByText("Server unavailable")).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "Simulate tile failure" }),
  );
  expect(screen.getByText(/Street tiles unavailable/)).toBeTruthy();
  expect(screen.getByLabelText("Mock field map")).toBeTruthy();
});
test("denied directory and empty authorized results never create properties", async () => {
  vi.mocked(loadPropertyData).mockResolvedValue({
    ...fixture,
    units: [],
    locations: [],
  });
  page();
  fireEvent.click(screen.getByRole("button", { name: "Choose" }));
  expect(await screen.findByText(/No properties match/)).toBeTruthy();
  cleanup();
  vi.mocked(loadPropertyData).mockRejectedValue(new Error("Denied"));
  page();
  fireEvent.click(screen.getByRole("button", { name: "Choose" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Set location manually" }),
  ).toBeNull();
});
test("server capture permission controls actions at every screen width", async () => {
  vi.mocked(loadPropertyData).mockResolvedValue({
    ...fixture,
    configuration: { ...fixture.configuration, can_edit_properties: false },
  });
  page();
  await choose();
  expect(screen.getByText(/Location capture unavailable/)).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Set location manually" }),
  ).toBeNull();
});
test("Properties tab selects into Map, and Sync reuses protected conflict review", async () => {
  page();
  fireEvent.click(screen.getByRole("button", { name: "Properties" }));
  fireEvent.click(await screen.findByRole("button", { name: /HU-SYNTHETIC/ }));
  expect(
    await screen.findByRole("heading", { name: "HU-SYNTHETIC" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Sync" }));
  expect(
    screen.getByText("Existing protected synchronization and conflict review"),
  ).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "HU-SYNTHETIC" })).toBeNull();
});
test("backgrounding clears capture state and stale GPS cannot restore it", async () => {
  let callback: PositionCallback | undefined;
  vi.spyOn(navigator, "geolocation", "get").mockReturnValue({
    getCurrentPosition: (success: PositionCallback) => {
      callback = success;
    },
  } as Geolocation);
  page();
  await choose();
  fireEvent.click(
    screen.getAllByRole("button", { name: "Capture GPS location" })[1],
  );
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: true,
  });
  fireEvent(document, new Event("visibilitychange"));
  callback?.({
    coords: { latitude: 12, longitude: 124, accuracy: 9 },
  } as GeolocationPosition);
  expect(screen.getByText("Field workspace locked")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "HU-SYNTHETIC" })).toBeNull();
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: false,
  });
});

test("manual workspace lock clears the directory selection before resuming", async () => {
  page();
  fireEvent.click(screen.getByRole("button", { name: "Properties" }));
  fireEvent.click(await screen.findByRole("button", { name: /HU-SYNTHETIC/ }));
  await screen.findByRole("heading", { name: "HU-SYNTHETIC" });
  fireEvent.click(screen.getByRole("button", { name: "Field menu" }));
  fireEvent.click(screen.getByRole("button", { name: "Lock workspace" }));
  expect(screen.getByText("Field workspace locked")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Resume field work" }));
  await screen.findByRole("heading", { name: "Select a property" });
  expect(screen.queryByRole("heading", { name: "HU-SYNTHETIC" })).toBeNull();
});
test("offline PIN unlock queues through the existing vault with UUID and expected revision; tabs relock", async () => {
  page(true);
  expect(
    screen.queryByRole("navigation", { name: "Field navigation" }),
  ).toBeNull();
  expect(screen.queryByText(/The barangay server is unavailable/)).toBeNull();
  await unlock();
  await choose();
  fireEvent.click(
    screen.getByRole("button", { name: "Set location manually" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Place synthetic test pin" }),
  );
  fireEvent.change(screen.getByLabelText("Location source"), {
    target: { value: "Synthetic field visit" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review location" }));
  fireEvent.change(screen.getByLabelText("Offline app PIN"), {
    target: { value: "12345678" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save location" }));
  await waitFor(() =>
    expect(queueLocationCommand).toHaveBeenCalledWith(
      "12345678",
      expect.objectContaining({
        housing_unit: id,
        expected_location: revision,
        operation_id: expect.any(String),
        coordinates: [124.5, 12.1],
      }),
    ),
  );
  expect(
    await screen.findByText(/Saved locally \/ Pending synchronization/),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Queue" }));
  expect(
    await screen.findByRole("button", { name: "Unlock field copy" }),
  ).toBeTruthy();
  expect(screen.queryByText("Synthetic field visit")).toBeNull();
});
test("revision conflicts block further writes until explicit full-workspace review", async () => {
  vi.mocked(savePropertyLocation).mockRejectedValue(
    Object.assign(new Error("conflict"), {
      isAxiosError: true,
      response: { status: 409 },
    }),
  );
  page();
  await choose();
  fireEvent.click(
    screen.getAllByRole("button", { name: "Capture GPS location" })[1],
  );
  fireEvent.click(screen.getByRole("button", { name: "Review location" }));
  fireEvent.click(screen.getByRole("button", { name: "Save location" }));
  expect(
    await screen.findByText(/Revision conflict\. Keep this draft/),
  ).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "Save location" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    screen.getByRole("link", {
      name: "Review revision conflict in full workspace",
    }),
  ).toBeTruthy();
});

test("registry field link selects the persisted property without a manual search", async () => {
  page(false, `/field/map?property=${id}`);
  await screen.findByRole("heading", { name: "HU-SYNTHETIC" });
  expect(savePropertyLocation).not.toHaveBeenCalled();
});

test("mobile conflict comparison preserves the draft until explicit discard and reload", async () => {
  vi.mocked(savePropertyLocation).mockRejectedValueOnce(
    Object.assign(new Error("conflict"), {
      isAxiosError: true,
      response: { status: 409 },
    }),
  );
  vi.mocked(loadCurrentPropertyLocation).mockResolvedValue({
    count: 1,
    revision: {
      ...fixture.locations![0],
      id: "new-revision",
      geometry: { type: "Point", coordinates: [124.8, 12.4] },
    },
  });
  page(false, `/field/map?property=${id}`);
  await screen.findByRole("heading", { name: "HU-SYNTHETIC" });
  fireEvent.click(
    screen.getAllByRole("button", { name: "Capture GPS location" })[1],
  );
  fireEvent.click(screen.getByRole("button", { name: "Review location" }));
  fireEvent.click(screen.getByRole("button", { name: "Save location" }));
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Compare current database location",
    }),
  );
  await screen.findByText(/Current database point: 12.400000, 124.800000/);
  expect((screen.getByLabelText("Latitude") as HTMLInputElement).value).toBe(
    "12.200000",
  );
  expect(savePropertyLocation).toHaveBeenCalledTimes(1);
  expect(
    (screen.getByRole("button", { name: "Save location" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(
    screen.getByRole("button", { name: "Discard draft and reload property" }),
  );
  await waitFor(() => expect(loadPropertyData).toHaveBeenCalledTimes(2));
  await screen.findByRole("heading", { name: "HU-SYNTHETIC" });
  expect(screen.queryByRole("button", { name: "Save location" })).toBeNull();
  expect(
    screen.queryByRole("region", { name: "Mobile location conflict review" }),
  ).toBeNull();
  expect(savePropertyLocation).toHaveBeenCalledTimes(1);
});

test("GPS review edits remain visible, clear GPS accuracy and require explicit rereview", async () => {
  page();
  await choose();
  fireEvent.click(
    screen.getAllByRole("button", { name: "Capture GPS location" })[1],
  );
  fireEvent.click(screen.getByRole("button", { name: "Review location" }));
  fireEvent.change(screen.getByLabelText("Latitude"), {
    target: { value: "12.3" },
  });
  expect(screen.getByLabelText("Longitude")).toBeTruthy();
  expect(
    screen.getByText("Reported accuracy: Unknown / Unverified"),
  ).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Location source"), {
    target: { value: "Synthetic known-coordinate correction" },
  });
  expect(
    (screen.getByLabelText("Location source") as HTMLInputElement).value,
  ).toBe("Synthetic known-coordinate correction");
  expect(screen.queryByRole("button", { name: "Save location" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Review location" }));
  fireEvent.click(screen.getByRole("button", { name: "Save location" }));
  await waitFor(() =>
    expect(savePropertyLocation).toHaveBeenCalledWith(
      expect.objectContaining({ id }),
      { latitude: 12.3, longitude: 124.6 },
      "Synthetic known-coordinate correction",
      "",
      "staff coordinate entry",
      expect.any(String),
    ),
  );
});

test("a conflict stays with its property and does not block a different property", async () => {
  const second = "00000000-0000-4000-8000-000000000007";
  vi.mocked(loadPropertyData).mockResolvedValue({
    ...fixture,
    units: [
      unit,
      {
        ...unit,
        id: second,
        reference: "HU-SECOND",
        label: "Second synthetic field property",
      },
    ],
  });
  vi.mocked(savePropertyLocation).mockRejectedValueOnce(
    Object.assign(new Error("conflict"), {
      isAxiosError: true,
      response: { status: 409 },
    }),
  );
  page();
  await choose();
  fireEvent.click(
    screen.getAllByRole("button", { name: "Capture GPS location" })[1],
  );
  fireEvent.click(screen.getByRole("button", { name: "Review location" }));
  fireEvent.click(screen.getByRole("button", { name: "Save location" }));
  await screen.findByText(/Revision conflict\. Keep this draft/);
  fireEvent.click(screen.getByRole("button", { name: "Choose" }));
  fireEvent.click(screen.getByRole("button", { name: /HU-SECOND/ }));
  expect(
    screen.queryByRole("link", {
      name: "Review revision conflict in full workspace",
    }),
  ).toBeNull();
  fireEvent.click(
    screen.getAllByRole("button", { name: "Capture GPS location" })[1],
  );
  fireEvent.click(screen.getByRole("button", { name: "Review location" }));
  expect(
    (screen.getByRole("button", { name: "Save location" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Choose" }));
  fireEvent.click(screen.getByRole("button", { name: /HU-SYNTHETIC/ }));
  expect(
    screen.getByRole("link", {
      name: "Review revision conflict in full workspace",
    }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Choose" }));
  fireEvent.click(screen.getByRole("button", { name: /HU-SECOND/ }));
  fireEvent.click(
    screen.getAllByRole("button", { name: "Capture GPS location" })[1],
  );
  fireEvent.click(screen.getByRole("button", { name: "Review location" }));
  fireEvent.click(screen.getByRole("button", { name: "Save location" }));
  await waitFor(() =>
    expect(savePropertyLocation).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: second, currentRevisionId: null }),
      expect.any(Object),
      "Browser device position",
      "8.50",
      "browser device position",
      expect.any(String),
    ),
  );
});
