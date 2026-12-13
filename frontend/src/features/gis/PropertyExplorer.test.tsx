// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PropertyExplorer from "./PropertyExplorer";
import { loadBoundaryStatus } from "./boundaryStatus";
import { loadRegistryBreakdown } from "./dashboard";
import {
  loadCurrentPropertyLocation,
  loadPropertyData,
  loadServerPropertySummary,
  savePropertyLocation,
  verifyPropertyLocation,
  type PropertyData,
} from "./properties";
vi.mock("./properties", async (original) => ({
  ...(await original<typeof import("./properties")>()),
  loadPropertyData: vi.fn(),
  loadCurrentPropertyLocation: vi.fn(),
  loadServerPropertySummary: vi.fn(),
  savePropertyLocation: vi.fn(),
  verifyPropertyLocation: vi.fn(),
}));
vi.mock("./dashboard", () => ({ loadRegistryBreakdown: vi.fn() }));
vi.mock("./boundaryStatus", async (original) => ({
  ...(await original<typeof import("./boundaryStatus")>()),
  loadBoundaryStatus: vi.fn(),
}));
vi.mock("./GeographicMap", () => ({
  default: ({
    onTileError,
    onPosition,
    editing,
    draftAccuracyM,
  }: {
    onTileError: () => void;
    onPosition: (position: { latitude: number; longitude: number }) => void;
    editing: boolean;
    draftAccuracyM?: number | null;
  }) => (
    <div
      role="region"
      aria-label="Property map test"
      data-draft-accuracy={draftAccuracyM ?? ""}
    >
      <button onClick={onTileError}>Simulate imagery failure</button>
      {editing && (
        <button onClick={() => onPosition({ latitude: 1.25, longitude: 2.5 })}>
          Choose synthetic point
        </button>
      )}
    </div>
  ),
}));
vi.mock("./PropertyRelations", () => ({
  default: () => <p>Protected relationship reads are separate.</p>,
}));
vi.mock("./PropertyLocationHistory", () => ({
  default: () => <p>Protected location history is separate.</p>,
}));
const fixture = (): PropertyData => ({
  configuration: {
    gis_enabled: false,
    can_edit: false,
    center: [0, 0],
    zoom: 1,
    providers: [],
    boundary_url: "/maps/synthetic.geojson",
  },
  units: [1, 2].map((id) => ({
    id: `p${id}`,
    reference: `HU-SYNTHETIC-${id}`,
    label: `Synthetic property ${id}`,
    house_number: "",
    address_text: "",
    property_type: "OTHER",
    is_active: true,
  })),
  households: [],
  locations: null,
  locationError: false,
});
beforeEach(() => {
  vi.mocked(loadBoundaryStatus).mockResolvedValue({
    available: false,
    reason: "SCOPE_NOT_CONFIGURED",
    selection_revision: null,
    boundary_version_id: null,
    version: null,
    geometry_digest: null,
  });
  vi.mocked(loadRegistryBreakdown).mockResolvedValue({
    generated_at: "2026-12-10T00:00:00Z",
    snapshot_consistent: true,
    property_types: {},
    property_puroks: {},
    household_puroks: {},
    family_puroks: {},
    resident_puroks: {},
  });
  vi.mocked(loadPropertyData).mockResolvedValue(fixture());
  vi.mocked(loadServerPropertySummary).mockResolvedValue({
    total: 2,
    active: 2,
    mapped: 1,
    unmapped: 1,
    verified: 1,
    pending: 0,
    rejected: 0,
    review: 0,
    mapping_percent: 50,
  });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function page() {
  render(
    <MemoryRouter>
      <PropertyExplorer />
    </MemoryRouter>,
  );
}
test("GIS shows the configured authoritative boundary state separately from the map outline", async () => {
  const data = fixture();
  data.configuration.gis_enabled = true;
  vi.mocked(loadPropertyData).mockResolvedValue(data);
  page();
  expect(
    await screen.findByText(/authoritative barangay scope is not configured/i),
  ).toBeTruthy();
  expect(
    screen.getByText(/displayed map outline remains indicative/i),
  ).toBeTruthy();
});

test("GIS labels an approved active version without promoting the indicative outline", async () => {
  const data = fixture();
  data.configuration.gis_enabled = true;
  vi.mocked(loadPropertyData).mockResolvedValue(data);
  vi.mocked(loadBoundaryStatus).mockResolvedValue({
    available: true,
    reason: null,
    selection_revision: "synthetic-selection",
    boundary_version_id: "synthetic-boundary",
    version: "Synthetic reviewed version",
    geometry_digest: "synthetic-digest",
  });
  page();
  expect(
    await screen.findByText(
      /Authoritative boundary active: version Synthetic reviewed version/,
    ),
  ).toBeTruthy();
  expect(
    screen.getByText(/displayed map outline remains indicative/i),
  ).toBeTruthy();
});
test("GIS does not infer boundary absence when status access fails", async () => {
  const data = fixture();
  data.configuration.gis_enabled = true;
  vi.mocked(loadPropertyData).mockResolvedValue(data);
  vi.mocked(loadBoundaryStatus).mockRejectedValue(new Error("denied"));
  page();
  expect(
    await screen.findByText(
      /Authoritative boundary status unavailable for this account/,
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/No approved boundary is active/)).toBeNull();
});
test("recorded breakdown explains its snapshot scope", async () => {
  const data = fixture();
  data.configuration.gis_enabled = true;
  vi.mocked(loadPropertyData).mockResolvedValue(data);
  page();
  expect(
    await screen.findByText(
      /These breakdown counts share one database snapshot/,
    ),
  ).toBeTruthy();
  expect(
    screen.getByText(/Other dashboard sections are loaded separately/),
  ).toBeTruthy();
});

test("recorded breakdown labels a caller-owned transaction as separate reads", async () => {
  const data = fixture();
  data.configuration.gis_enabled = true;
  vi.mocked(loadPropertyData).mockResolvedValue(data);
  vi.mocked(loadRegistryBreakdown).mockResolvedValue({
    generated_at: "2026-12-10T00:00:00Z",
    snapshot_consistent: false,
    property_types: {},
    property_puroks: {},
    household_puroks: {},
    family_puroks: {},
    resident_puroks: {},
  });
  page();
  expect(
    await screen.findByText(/These breakdown counts were read separately/),
  ).toBeTruthy();
});
test("unlinked physical properties remain selectable and disabled GIS is unknown", async () => {
  page();
  fireEvent.click(
    await screen.findByRole("button", {
      name: "HU-SYNTHETIC-2 Synthetic property 2",
    }),
  );
  expect(
    screen.getByRole("link", { name: "View full record" }).getAttribute("href"),
  ).toBe("/housing/p2");
  expect(screen.getByText("Location: unknown")).toBeTruthy();
  expect(screen.getByText(/GIS storage is disabled/)).toBeTruthy();
  expect(screen.getByText(/Mapping completion: Unavailable/)).toBeTruthy();
});
test("filters affect the property directory, not the all-record summary denominator", async () => {
  page();
  await screen.findByRole("button", {
    name: "HU-SYNTHETIC-2 Synthetic property 2",
  });
  fireEvent.change(screen.getByLabelText("Search properties"), {
    target: { value: "HU-SYNTHETIC-1" },
  });
  expect(
    screen.getByRole("heading", { name: "Property directory (1)" }),
  ).toBeTruthy();
  const summary = screen.getByRole("region", { name: "Database GIS summary" });
  expect(
    within(summary).getByText("Physical properties").parentElement?.textContent,
  ).toContain("2");
});
test("load denial never becomes empty successful metrics", async () => {
  vi.mocked(loadPropertyData).mockRejectedValue(new Error("Denied"));
  page();
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(
    screen.queryByRole("region", { name: "Database GIS summary" }),
  ).toBeNull();
});
test("a failed location read is explicitly unavailable and missing boundary disables shading", async () => {
  vi.mocked(loadPropertyData).mockResolvedValue({
    ...fixture(),
    configuration: { ...fixture().configuration, gis_enabled: true },
    locationError: true,
  });
  page();
  expect(
    await screen.findByText(/Location revisions could not be read/),
  ).toBeTruthy();
  expect(
    (
      screen.getByLabelText(
        "Shade outside displayed boundary",
      ) as HTMLInputElement
    ).disabled,
  ).toBe(true);
  expect(
    await screen.findByText(/Boundary unavailable. No outline/),
  ).toBeTruthy();
});

test("imagery failure offers a boundary-only view without hiding property records", async () => {
  page();
  fireEvent.click(
    await screen.findByRole("button", { name: "Simulate imagery failure" }),
  );
  expect(screen.getByText(/OpenStreetMap tiles are unavailable/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Online street map"));
  expect(
    (screen.getByLabelText("Online street map") as HTMLInputElement).checked,
  ).toBe(false);
  expect(
    screen.getByRole("button", {
      name: "HU-SYNTHETIC-1 Synthetic property 1",
    }),
  ).toBeTruthy();
});

test("server coverage is distinct from loaded records and denial stays unavailable", async () => {
  vi.mocked(loadPropertyData).mockResolvedValue({
    ...fixture(),
    configuration: { ...fixture().configuration, gis_enabled: true },
  });
  page();
  expect(
    await screen.findByText(/1 of 2 physical properties mapped/),
  ).toBeTruthy();
  expect(
    screen.getByRole("region", { name: "Database GIS summary" }),
  ).toBeTruthy();
  cleanup();
  vi.mocked(loadServerPropertySummary).mockRejectedValue(new Error("Denied"));
  page();
  expect(
    await screen.findByText(/Database coverage is unavailable/),
  ).toBeTruthy();
  expect(
    screen.getByRole("heading", { name: "Property directory (2)" }),
  ).toBeTruthy();
});

test("authorized unlinked property can save a manual unverified point", async () => {
  vi.mocked(loadPropertyData).mockResolvedValue({
    ...fixture(),
    configuration: {
      ...fixture().configuration,
      gis_enabled: true,
      can_edit_properties: true,
    },
    locations: [],
  });
  page();
  fireEvent.click(
    await screen.findByRole("button", {
      name: "HU-SYNTHETIC-2 Synthetic property 2",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Record Location" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Choose synthetic point" }),
  );
  fireEvent.change(screen.getByLabelText("Location source"), {
    target: { value: "Synthetic field note" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Save unverified location" }),
  );
  await waitFor(() =>
    expect(savePropertyLocation).toHaveBeenCalledWith(
      expect.objectContaining({ id: "p2" }),
      { latitude: 1.25, longitude: 2.5 },
      "Synthetic field note",
      "",
      "Staff map selection",
    ),
  );
  expect(await screen.findByText(/Property location saved/)).toBeTruthy();
});

test("a stale house revision shows server comparison and requires explicit refresh", async () => {
  vi.mocked(loadPropertyData).mockResolvedValue({
    ...fixture(),
    configuration: {
      ...fixture().configuration,
      gis_enabled: true,
      can_edit_properties: true,
    },
    locations: [],
  });
  vi.mocked(savePropertyLocation).mockRejectedValue(
    Object.assign(new Error("conflict"), {
      isAxiosError: true,
      response: { status: 409 },
    }),
  );
  vi.mocked(loadCurrentPropertyLocation).mockResolvedValue({
    count: 1,
    revision: {
      id: "new-revision",
      housing_unit: "p2",
      geometry: { type: "Point", coordinates: [3.5, 4.5] },
      source: "Synthetic concurrent correction",
      accuracy_m: null,
      verification_status: "unverified",
      superseded_by: null,
      created_at: "2026-12-03T00:00:00Z",
      verified_at: null,
    },
  });
  page();
  fireEvent.click(
    await screen.findByRole("button", { name: /Synthetic property 2/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Record Location" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Choose synthetic point" }),
  );
  fireEvent.change(screen.getByLabelText("Location source"), {
    target: { value: "Synthetic field note" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Save unverified location" }),
  );
  const review = await screen.findByRole("region", {
    name: "Location conflict review",
  });
  expect(review.textContent).toContain("1.250000, 2.500000");
  expect(review.textContent).toContain("4.500000, 3.500000");
  expect(review.textContent).toContain("Synthetic concurrent correction");
  expect(loadCurrentPropertyLocation).toHaveBeenCalledWith("p2");
  expect(
    screen
      .getByRole("button", { name: "Save unverified location" })
      .hasAttribute("disabled"),
  ).toBe(true);
  expect(savePropertyLocation).toHaveBeenCalledTimes(1);
  fireEvent.click(
    screen.getByRole("button", { name: "Discard draft and refresh property" }),
  );
  await waitFor(() => expect(loadPropertyData).toHaveBeenCalledTimes(2));
  expect(savePropertyLocation).toHaveBeenCalledTimes(1);
});

test("a denied conflict read never substitutes a database point", async () => {
  vi.mocked(loadPropertyData).mockResolvedValue({
    ...fixture(),
    configuration: {
      ...fixture().configuration,
      gis_enabled: true,
      can_edit_properties: true,
    },
    locations: [],
  });
  vi.mocked(savePropertyLocation).mockRejectedValue(
    Object.assign(new Error("conflict"), {
      isAxiosError: true,
      response: { status: 409 },
    }),
  );
  vi.mocked(loadCurrentPropertyLocation).mockRejectedValue(new Error("Denied"));
  page();
  fireEvent.click(
    await screen.findByRole("button", { name: /Synthetic property 2/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Record Location" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Choose synthetic point" }),
  );
  fireEvent.change(screen.getByLabelText("Location source"), {
    target: { value: "Synthetic field note" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Save unverified location" }),
  );
  const review = await screen.findByRole("region", {
    name: "Location conflict review",
  });
  expect(review.textContent).toMatch(/could not be read/);
  expect(review.textContent).not.toContain("Current database point:");
  expect(savePropertyLocation).toHaveBeenCalledTimes(1);
});

test("device position proposes a reviewable unverified draft", async () => {
  vi.mocked(loadPropertyData).mockResolvedValue({
    ...fixture(),
    configuration: {
      ...fixture().configuration,
      gis_enabled: true,
      can_edit_properties: true,
    },
    locations: [],
  });
  vi.stubGlobal("navigator", {
    geolocation: {
      getCurrentPosition: (success: PositionCallback) =>
        success({
          coords: { latitude: 1.25, longitude: 2.5, accuracy: 12.5 },
        } as GeolocationPosition),
    },
  });
  page();
  fireEvent.click(
    await screen.findByRole("button", { name: /Synthetic property 2/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Record Location" }));
  fireEvent.click(screen.getByRole("button", { name: "Use device GPS" }));
  expect(screen.getByText(/1.250000, 2.500000/)).toBeTruthy();
  expect(
    (screen.getByLabelText("Location source") as HTMLInputElement).value,
  ).toBe("Browser device position");
  expect(
    (screen.getByLabelText("Accuracy in meters (optional)") as HTMLInputElement)
      .value,
  ).toBe("12.5");
  expect(
    screen
      .getByRole("region", { name: "Property map test" })
      .getAttribute("data-draft-accuracy"),
  ).toBe("12.5");
  expect(savePropertyLocation).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Choose synthetic point" }),
  );
  expect(
    (screen.getByLabelText("Location source") as HTMLInputElement).value,
  ).toBe("");
  expect(
    (screen.getByLabelText("Accuracy in meters (optional)") as HTMLInputElement)
      .value,
  ).toBe("");
  expect(
    screen
      .getByRole("region", { name: "Property map test" })
      .getAttribute("data-draft-accuracy"),
  ).toBe("");
});

test.each([
  [1, /permission denied/],
  [3, /timed out/],
])(
  "device location error %s keeps manual entry available",
  async (code, message) => {
    vi.mocked(loadPropertyData).mockResolvedValue({
      ...fixture(),
      configuration: {
        ...fixture().configuration,
        gis_enabled: true,
        can_edit_properties: true,
      },
      locations: [],
    });
    const getCurrentPosition = vi.fn(
      (
        _success: PositionCallback,
        error: PositionErrorCallback,
        _options?: PositionOptions,
      ) => error({ code } as GeolocationPositionError),
    );
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });
    page();
    fireEvent.click(
      await screen.findByRole("button", { name: /Synthetic property 2/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Record Location" }));
    fireEvent.click(screen.getByRole("button", { name: "Use device GPS" }));
    expect(screen.getByText(message)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Preview typed coordinates" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Save unverified location" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(getCurrentPosition.mock.calls[0][2]).toEqual({
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 0,
    });
  },
);

test("invalid or stale device positions never replace the house draft", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.mocked(loadPropertyData).mockResolvedValue({
    ...fixture(),
    configuration: {
      ...fixture().configuration,
      gis_enabled: true,
      can_edit_properties: true,
    },
    locations: [],
  });
  let success: PositionCallback = () => {};
  vi.stubGlobal("navigator", {
    geolocation: {
      getCurrentPosition: (callback: PositionCallback) => {
        success = callback;
      },
    },
  });
  page();
  fireEvent.click(
    await screen.findByRole("button", { name: /Synthetic property 2/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Record Location" }));
  fireEvent.click(screen.getByRole("button", { name: "Use device GPS" }));
  act(() =>
    success({
      coords: { latitude: Number.NaN, longitude: 2.5, accuracy: 10 },
    } as GeolocationPosition),
  );
  expect(screen.getByText(/Invalid device position/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  act(() =>
    success({
      coords: { latitude: 1.25, longitude: 2.5, accuracy: 10 },
    } as GeolocationPosition),
  );
  fireEvent.click(screen.getByRole("button", { name: "Record Location" }));
  expect(
    (screen.getByLabelText("Location source") as HTMLInputElement).value,
  ).toBe("");
  expect(savePropertyLocation).not.toHaveBeenCalled();
});

test("a synchronous browser location failure leaves the editor usable", async () => {
  vi.mocked(loadPropertyData).mockResolvedValue({
    ...fixture(),
    configuration: {
      ...fixture().configuration,
      gis_enabled: true,
      can_edit_properties: true,
    },
    locations: [],
  });
  vi.stubGlobal("navigator", {
    geolocation: {
      getCurrentPosition: () => {
        throw new Error("Unavailable");
      },
    },
  });
  page();
  fireEvent.click(
    await screen.findByRole("button", { name: /Synthetic property 2/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Record Location" }));
  fireEvent.click(screen.getByRole("button", { name: "Use device GPS" }));
  expect(screen.getByText(/could not be requested/)).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Preview typed coordinates" }),
  ).toBeTruthy();
});

test("known house coordinates must be previewed before an unverified save", async () => {
  vi.mocked(loadPropertyData).mockResolvedValue({
    ...fixture(),
    configuration: {
      ...fixture().configuration,
      gis_enabled: true,
      can_edit_properties: true,
    },
    locations: [],
  });
  page();
  fireEvent.click(
    await screen.findByRole("button", { name: /Synthetic property 2/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Record Location" }));
  fireEvent.change(screen.getByLabelText("House latitude"), {
    target: { value: "91" },
  });
  fireEvent.change(screen.getByLabelText("House longitude"), {
    target: { value: "2.3456" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Preview typed coordinates" }),
  );
  expect(screen.getByRole("alert").textContent).toMatch(/valid latitude/);
  expect(
    screen
      .getByRole("button", { name: "Save unverified location" })
      .hasAttribute("disabled"),
  ).toBe(true);
  fireEvent.change(screen.getByLabelText("House latitude"), {
    target: { value: "1.2345" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Preview typed coordinates" }),
  );
  fireEvent.change(screen.getByLabelText("Location source"), {
    target: { value: "Synthetic field survey" },
  });
  expect(screen.getByText(/1.234500, 2.345600/)).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "Save unverified location" }),
  );
  await waitFor(() =>
    expect(savePropertyLocation).toHaveBeenCalledWith(
      expect.objectContaining({ id: "p2" }),
      { latitude: 1.2345, longitude: 2.3456 },
      "Synthetic field survey",
      "",
      "Staff coordinate entry",
    ),
  );
});

test("authorized staff can verify the selected current revision", async () => {
  vi.mocked(loadPropertyData).mockResolvedValue({
    ...fixture(),
    configuration: {
      ...fixture().configuration,
      gis_enabled: true,
      can_edit_properties: true,
    },
    locations: [
      {
        id: "synthetic-revision",
        housing_unit: "p1",
        geometry: { type: "Point", coordinates: [2.5, 1.25] },
        source: "Synthetic test",
        accuracy_m: null,
        verification_status: "unverified",
        superseded_by: null,
        created_at: "2026-01-01T00:00:00Z",
        verified_at: null,
      },
    ],
  });
  page();
  fireEvent.click(
    await screen.findByRole("button", {
      name: "HU-SYNTHETIC-1 Synthetic property 1",
    }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Verify current location" }),
  );
  await waitFor(() =>
    expect(verifyPropertyLocation).toHaveBeenCalledWith("synthetic-revision"),
  );
  expect(
    await screen.findByText(/Current property location verified/),
  ).toBeTruthy();
});

test("stale verification compares the current revision without retrying", async () => {
  const old = {
    id: "synthetic-old-revision",
    housing_unit: "p1",
    geometry: { type: "Point", coordinates: [2.5, 1.25] },
    source: "Synthetic first observation",
    accuracy_m: null,
    verification_status: "unverified",
    superseded_by: null,
    created_at: "2026-01-01T00:00:00Z",
    verified_at: null,
  };
  vi.mocked(loadPropertyData).mockResolvedValue({
    ...fixture(),
    configuration: {
      ...fixture().configuration,
      gis_enabled: true,
      can_edit_properties: true,
    },
    locations: [old],
  });
  vi.mocked(verifyPropertyLocation).mockRejectedValue(
    Object.assign(new Error("conflict"), {
      isAxiosError: true,
      response: { status: 409 },
    }),
  );
  vi.mocked(loadCurrentPropertyLocation).mockResolvedValue({
    count: 1,
    revision: {
      ...old,
      id: "synthetic-new-revision",
      geometry: { type: "Point", coordinates: [3.5, 4.5] },
      source: "Synthetic correction",
    },
  });
  page();
  fireEvent.click(
    await screen.findByRole("button", { name: /Synthetic property 1/ }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Verify current location" }),
  );
  const review = await screen.findByRole("region", {
    name: "Location conflict review",
  });
  expect(review.textContent).toContain(
    "Attempted verification of revision: synthetic-old-revision",
  );
  expect(review.textContent).toContain("4.500000, 3.500000");
  expect(verifyPropertyLocation).toHaveBeenCalledTimes(1);
  expect(
    screen
      .getByRole("button", { name: "Verify current location" })
      .hasAttribute("disabled"),
  ).toBe(true);
  fireEvent.click(
    screen.getByRole("button", { name: "Refresh property after conflict" }),
  );
  await waitFor(() => expect(loadPropertyData).toHaveBeenCalledTimes(2));
  expect(verifyPropertyLocation).toHaveBeenCalledTimes(1);
});
