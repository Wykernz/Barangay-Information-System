// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import OfflineGeographicMap from "./OfflineGeographicMap";

import type { Boundary } from "../features/gis/boundary";

import type { Position, Provider } from "../features/gis/api";

type MockMapProps = {
  provider: Provider | undefined;
  boundary: Boundary | null;
  boundaryFocus: number;
  draft: Position | null;
  draftAccuracyM: number | null;
  editing: boolean;
  onPosition: (position: Position) => void;
};

const state = vi.hoisted(() => ({
  mapProps: vi.fn(),
}));

vi.mock("../features/gis/GeographicMap", () => ({
  default: (props: MockMapProps) => {
    state.mapProps(props);

    return (
      <div aria-label="Synthetic map renderer">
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

        <button
          type="button"
          onClick={() =>
            props.onPosition({
              latitude: 100,
              longitude: 200,
            })
          }
        >
          Select invalid map position
        </button>
      </div>
    );
  },
}));

function createBoundary(): Boundary {
  return {
    type: "FeatureCollection",

    metadata: {
      schema_version: 1,

      boundary_id: "PH0806003173",

      boundary_version: "synthetic-test-v1",

      name: "Synthetic boundary test fixture",

      status: "indicative",

      officially_verified: false,

      crs: "EPSG:4326",

      source_agency: "Synthetic test fixture",

      source_url: "https://example.invalid/boundary",

      source_date: "2025-02-13",

      source_version: null,

      licence: "Synthetic test only",

      verified_by: null,

      verified_at: null,

      official_area_m2: null,

      calculated_area_m2: null,

      calculated_perimeter_m: null,
    },

    features: [
      {
        type: "Feature",

        properties: {},

        geometry: {
          type: "Polygon",

          coordinates: [
            [
              [124.59, 12.07],
              [124.6, 12.07],
              [124.6, 12.08],
              [124.59, 12.08],
              [124.59, 12.07],
            ],
          ],
        },
      },
    ],
  };
}

const fetchMock = vi.fn();

function mockBoundaryResponse(data: unknown = createBoundary()) {
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => data,
  });
}

function latestMapProps(): MockMapProps {
  const call = state.mapProps.mock.calls.at(-1);

  if (!call) {
    throw new Error("Map renderer was not called.");
  }

  return call[0] as MockMapProps;
}

function renderMap(
  overrides: Partial<React.ComponentProps<typeof OfflineGeographicMap>> = {},
) {
  const props = {
    latitude: "",
    longitude: "",
    accuracy: "",
    onPosition: vi.fn(),
    ...overrides,
  };

  const view = render(<OfflineGeographicMap {...props} />);

  return {
    ...view,
    props,
  };
}

async function waitForMap() {
  await screen.findByRole("button", {
    name: "Select synthetic map position",
  });
}

beforeEach(() => {
  fetchMock.mockReset();

  state.mapProps.mockClear();

  vi.stubGlobal("fetch", fetchMock);

  mockBoundaryResponse();
});

afterEach(() => {
  cleanup();

  vi.unstubAllGlobals();

  vi.clearAllMocks();
});

describe("Offline geographic map", () => {
  test("loads only the approved local boundary without an external tile provider", async () => {
    renderMap();

    await waitForMap();

    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(fetchMock).toHaveBeenCalledWith(
      "/maps/payahan.geojson",
      expect.objectContaining({
        method: "GET",
        credentials: "omit",
        signal: expect.any(AbortSignal),
      }),
    );

    expect(latestMapProps().provider).toBeUndefined();

    expect(latestMapProps().boundary?.metadata.boundary_id).toBe(
      "PH0806003173",
    );
  });

  test("displays indicative status and dataset attribution", async () => {
    renderMap();

    await waitForMap();

    expect(
      screen.getByText(/Indicative boundary.*Official verification pending/),
    ).toBeTruthy();

    expect(screen.getByText("Synthetic test fixture")).toBeTruthy();

    expect(screen.getByText("synthetic-test-v1")).toBeTruthy();

    expect(screen.getByText("Synthetic test only")).toBeTruthy();
  });

  test("passes valid coordinates and reported accuracy to the renderer", async () => {
    renderMap({
      latitude: "12.071500",
      longitude: "124.592200",
      accuracy: "8.5",
    });

    await waitForMap();

    expect(latestMapProps().draft).toEqual({
      latitude: 12.0715,
      longitude: 124.5922,
    });

    expect(latestMapProps().draftAccuracyM).toBe(8.5);

    expect(screen.getByText("±8.5 m")).toBeTruthy();
  });

  test("does not create a marker for empty coordinates", async () => {
    renderMap();

    await waitForMap();

    expect(latestMapProps().draft).toBeNull();

    expect(latestMapProps().draftAccuracyM).toBeNull();
  });

  test("rejects invalid coordinates and negative accuracy", async () => {
    renderMap({
      latitude: "91",
      longitude: "124.5922",
      accuracy: "-5",
    });

    await waitForMap();

    expect(latestMapProps().draft).toBeNull();

    expect(latestMapProps().draftAccuracyM).toBeNull();
  });

  test("updates the proposed marker when coordinates change", async () => {
    const view = renderMap();

    await waitForMap();

    view.rerender(
      <OfflineGeographicMap
        {...view.props}
        latitude="12.072000"
        longitude="124.593000"
        accuracy="12"
      />,
    );

    expect(latestMapProps().draft).toEqual({
      latitude: 12.072,
      longitude: 124.593,
    });

    expect(latestMapProps().draftAccuracyM).toBe(12);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("map selection returns a proposed coordinate without saving it", async () => {
    const { props } = renderMap();

    await waitForMap();

    expect(props.onPosition).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Select synthetic map position",
      }),
    );

    expect(props.onPosition).toHaveBeenCalledOnce();

    expect(props.onPosition).toHaveBeenCalledWith({
      latitude: 12.0715,
      longitude: 124.5922,
    });
  });

  test("rejects invalid positions emitted by the renderer", async () => {
    const { props } = renderMap();

    await waitForMap();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Select invalid map position",
      }),
    );

    expect(props.onPosition).not.toHaveBeenCalled();
  });

  test("disabled editing cannot update the proposed coordinates", async () => {
    const { props } = renderMap({
      disabled: true,
    });

    await waitForMap();

    expect(latestMapProps().editing).toBe(false);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Select synthetic map position",
      }),
    );

    expect(props.onPosition).not.toHaveBeenCalled();
  });

  test("requests boundary focus when the staff member selects it", async () => {
    renderMap();

    await waitForMap();

    const initialFocus = latestMapProps().boundaryFocus;

    fireEvent.click(
      screen.getByRole("button", {
        name: "View barangay boundary",
      }),
    );

    expect(latestMapProps().boundaryFocus).toBe(initialFocus + 1);
  });

  test("shows the fallback when the local boundary cannot be loaded", async () => {
    fetchMock.mockRejectedValue(new Error("Local data unavailable"));

    renderMap();

    await screen.findByText(/Local geographic boundary is unavailable/);

    expect(state.mapProps).not.toHaveBeenCalled();

    expect(
      screen.getByRole("button", {
        name: "Retry local map",
      }),
    ).toBeTruthy();
  });

  test("rejects malformed boundary data", async () => {
    mockBoundaryResponse({
      type: "FeatureCollection",
      features: [],
    });

    renderMap();

    await screen.findByText(/Local geographic boundary is unavailable/);

    expect(state.mapProps).not.toHaveBeenCalled();
  });

  test("rejects a boundary belonging to another geographic identifier", async () => {
    const boundary = createBoundary();

    boundary.metadata.boundary_id = "unexpected-id";

    mockBoundaryResponse(boundary);

    renderMap();

    await screen.findByText(/Local geographic boundary is unavailable/);

    expect(state.mapProps).not.toHaveBeenCalled();
  });

  test("rejects simulated boundaries for field capture", async () => {
    const boundary = createBoundary();

    boundary.metadata.status = "simulated";

    mockBoundaryResponse(boundary);

    renderMap();

    await screen.findByText(/Local geographic boundary is unavailable/);

    expect(state.mapProps).not.toHaveBeenCalled();
  });

  test("allows retry after an unavailable local boundary", async () => {
    fetchMock.mockRejectedValueOnce(new Error("Local data unavailable"));

    renderMap();

    const retry = await screen.findByRole("button", {
      name: "Retry local map",
    });

    fireEvent.click(retry);

    await waitForMap();

    expect(fetchMock).toHaveBeenCalledTimes(2);

    expect(latestMapProps().boundary).toBeTruthy();
  });

  test("aborts the pending boundary request when unmounted", async () => {
    fetchMock.mockImplementation(() => new Promise(() => {}));

    const view = renderMap();

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledOnce();
    });

    const signal = fetchMock.mock.calls[0][1].signal as AbortSignal;

    expect(signal.aborted).toBe(false);

    view.unmount();

    expect(signal.aborted).toBe(true);
  });
});
