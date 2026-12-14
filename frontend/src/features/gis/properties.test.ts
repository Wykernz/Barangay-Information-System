import { afterEach, expect, test, vi } from "vitest";
import { api } from "../../api";
import {
  buildProperties,
  filterProperties,
  loadCurrentPropertyLocation,
  loadPropertyData,
  propertyMapUrl,
  propertySummary,
  revisionCoordinates,
  savePropertyLocation,
  verifyPropertyLocation,
  type LocationRevision,
  type PropertyUnit,
} from "./properties";
import type { MapHousehold } from "./api";

export const units: PropertyUnit[] = [1, 2, 3].map((id) => ({
  id: `p${id}`,
  reference: `HU-SYNTHETIC-${id}`,
  label: `Synthetic property ${id}`,
  house_number: `${id}`,
  address_text: "Synthetic only",
  property_type: "PRIVATE_HOME",
  is_active: true,
}));
export const households: MapHousehold[] = [1, 2].map((id) => ({
  id: `h${id}`,
  reference: `HH-SYNTHETIC-${id}`,
  label: `Synthetic household ${id}`,
  is_active: true,
  housing_unit: "p1",
  housing_label: "Synthetic property 1",
  occupancy_conflict: false,
  location: null,
}));
export const revisions: LocationRevision[] = [1, 2].map((id) => ({
  id: `r${id}`,
  housing_unit: `p${id}`,
  geometry: { type: "Point", coordinates: [id, id] },
  source: "Synthetic test",
  accuracy_m: null,
  verification_status: id === 1 ? "verified" : "unverified",
  superseded_by: null,
  created_at: "2026-11-30T00:00:00Z",
  verified_at: null,
}));
afterEach(() => vi.restoreAllMocks());

test("recorded coverage includes rejected revisions without treating them as mapped", () => {
  const rows = buildProperties({
    units,
    households,
    locations: [{ ...revisions[0], verification_status: "rejected" }],
  });
  expect(propertySummary(rows)).toMatchObject({
    recorded: 1,
    recordedPercent: 33,
    mapped: 0,
    rejected: 1,
    unmapped: 2,
  });
  expect(
    propertySummary(
      buildProperties({ units, households, locations: null }),
      false,
    ),
  ).toMatchObject({ recorded: null, recordedPercent: null });
  expect(propertySummary([]).recordedPercent).toBeNull();
});
test("current property conflict reads are filtered and never choose among duplicates", async () => {
  const get = vi
    .spyOn(api, "get")
    .mockResolvedValueOnce({
      data: { count: 1, results: [revisions[0]] },
    })
    .mockResolvedValueOnce({
      data: { count: 2, results: revisions },
    });
  expect(await loadCurrentPropertyLocation("p1")).toEqual({
    count: 1,
    revision: revisions[0],
  });
  expect(get).toHaveBeenCalledWith("housing-locations/current/", {
    params: { housing_unit: "p1", page: 1 },
  });
  expect(await loadCurrentPropertyLocation("p1")).toEqual({
    count: 2,
    revision: null,
  });
  expect(revisionCoordinates(revisions[0])).toBe("1.000000, 1.000000");
  expect(
    revisionCoordinates({
      ...revisions[0],
      geometry: { type: "Point", coordinates: [Number.NaN, 1] },
    }),
  ).toBe("Unavailable");
});
test("manual property writes send source coordinates and expected revision", async () => {
  vi.spyOn(api, "get").mockResolvedValue({ data: {} });
  const post = vi.spyOn(api, "post").mockResolvedValue({ data: {} });
  const rows = buildProperties({ units, households, locations: revisions });
  await savePropertyLocation(
    rows[2],
    { latitude: 1.25, longitude: 2.5 },
    " Synthetic field note ",
    "25",
  );
  expect(post).toHaveBeenCalledWith("housing-locations/", {
    housing_unit: "p3",
    coordinates: [2.5, 1.25],
    expected_location: null,
    source: "Synthetic field note",
    collection_method: "Staff map selection",
    source_crs: "EPSG:4326",
    accuracy_m: "25",
  });
  await savePropertyLocation(
    rows[0],
    { latitude: 1, longitude: 2 },
    "Correction",
    "",
  );
  expect(post).toHaveBeenLastCalledWith(
    "housing-locations/",
    expect.objectContaining({ expected_location: "r1", accuracy_m: null }),
  );
  await verifyPropertyLocation("r1");
  expect(post).toHaveBeenLastCalledWith("housing-locations/r1/verify/");
  const rejected = buildProperties({
    units: [units[2]],
    households: [],
    locations: [
      {
        ...revisions[0],
        id: "rejected-revision",
        housing_unit: "p3",
        verification_status: "rejected",
      },
    ],
  })[0];
  await savePropertyLocation(
    rejected,
    { latitude: 1, longitude: 2 },
    "Recapture",
    "",
  );
  expect(post).toHaveBeenLastCalledWith(
    "housing-locations/",
    expect.objectContaining({ expected_location: "rejected-revision" }),
  );
});

test("a queued property write forwards its stable operation ID", async () => {
  vi.spyOn(api, "get").mockResolvedValue({ data: {} });
  const post = vi.spyOn(api, "post").mockResolvedValue({ data: {} });
  const property = buildProperties({
    units,
    households,
    locations: revisions,
  })[2];
  await savePropertyLocation(
    property,
    { latitude: 1.25, longitude: 2.5 },
    "Synthetic retry",
    "",
    "Staff map selection",
    "00000000-0000-4000-8000-000000000006",
  );
  expect(post).toHaveBeenCalledWith(
    "housing-locations/",
    expect.objectContaining({
      operation_id: "00000000-0000-4000-8000-000000000006",
    }),
  );
});

test("browser device proposals preserve their collection method", async () => {
  vi.spyOn(api, "get").mockResolvedValue({ data: {} });
  const post = vi.spyOn(api, "post").mockResolvedValue({ data: {} });
  const property = buildProperties({
    units,
    households,
    locations: revisions,
  })[2];
  await savePropertyLocation(
    property,
    { latitude: 1.25, longitude: 2.5 },
    "Synthetic device observation",
    "12.5",
    "Browser device position",
  );
  expect(post).toHaveBeenCalledWith(
    "housing-locations/",
    expect.objectContaining({
      collection_method: "Browser device position",
      accuracy_m: "12.5",
    }),
  );
});
test("counts physical properties once, includes unlinked units and deduplicates shared households", () => {
  const rows = buildProperties({
    units: [...units, units[0]],
    households: [...households, households[0]],
    locations: revisions,
  });
  expect(propertySummary(rows)).toMatchObject({
    total: 3,
    households: 2,
    withoutHousehold: 2,
    mapped: 2,
    verified: 1,
    pending: 1,
    unmapped: 1,
    percent: 67,
  });
  expect(rows[1].location?.id).toBe("r2");
  expect(propertySummary(rows).types).toEqual({ "Private home": 3 });
});
test("disabled/unreadable GIS does not substitute household points or report zero coverage", () => {
  const rows = buildProperties({ units, households, locations: null });
  expect(
    rows.every(
      (row) => row.location === null && row.locationState === "unknown",
    ),
  ).toBe(true);
  expect(propertySummary(rows, false)).toMatchObject({
    mapped: null,
    unmapped: null,
    verified: null,
    percent: null,
  });
  expect(propertySummary([], false).mapped).toBeNull();
});
test("historical points are ignored and multiple current revisions require review", () => {
  const historical = { ...revisions[0], id: "old", superseded_by: "r1" };
  expect(
    buildProperties({
      units,
      households,
      locations: [...revisions, historical],
    })[0].location?.id,
  ).toBe("r1");
  const rows = buildProperties({
    units,
    households,
    locations: [...revisions, { ...revisions[0], id: "conflict" }],
  });
  expect(rows[0]).toMatchObject({ locationState: "conflict", location: null });
  expect(propertySummary(rows).review).toBe(1);
});
test.each([
  [181, 0],
  [0, 91],
  [NaN, 0],
])("invalid coordinates %j never become markers", (longitude, latitude) => {
  expect(
    buildProperties({
      units,
      households,
      locations: [
        {
          ...revisions[0],
          geometry: { type: "Point", coordinates: [longitude, latitude] },
        },
      ],
    })[0],
  ).toMatchObject({ locationState: "invalid", location: null });
});
test("rejected and unexpected statuses do not imply mapped or verified locations", () => {
  const rows = buildProperties({
    units,
    households,
    locations: [
      { ...revisions[0], verification_status: "rejected" },
      { ...revisions[1], verification_status: "unexpected" },
    ],
  });
  expect(rows[0].locationState).toBe("rejected");
  expect(rows[1].locationState).toBe("invalid");
  expect(propertySummary(rows)).toMatchObject({
    rejected: 1,
    review: 1,
    mapped: 0,
  });
});
test("search/filtering uses property and linked-household facts without changing summary totals", () => {
  const rows = buildProperties({ units, households, locations: revisions });
  const filters = {
    search: "HH-SYNTHETIC-2",
    status: "all",
    type: "all",
    location: "all",
    linked: "all",
  };
  expect(filterProperties(rows, filters).map((r) => r.id)).toEqual(["p1"]);
  expect(
    filterProperties(rows, { ...filters, search: "", linked: "unlinked" }),
  ).toHaveLength(2);
  expect(
    filterProperties(rows, { ...filters, search: "", location: "verified" }),
  ).toHaveLength(1);
  expect(propertySummary(rows).total).toBe(3);
  expect(propertyMapUrl("synthetic/id")).toBe(
    "/gis/properties?property=synthetic%2Fid",
  );
});
test("recorded property purok filter keeps unrecorded units separate", () => {
  const rows = buildProperties({
    units: [{ ...units[0], purok_sitio: "Purok 1" }, units[1]],
    households: [],
    locations: [],
  });
  const filters = {
    search: "",
    status: "all",
    type: "all",
    location: "all",
    linked: "all",
  };
  expect(
    filterProperties(rows, { ...filters, purok: "Purok 1" }).map(
      (row) => row.id,
    ),
  ).toEqual(["p1"]);
  expect(
    filterProperties(rows, { ...filters, purok: "Not recorded" }).map(
      (row) => row.id,
    ),
  ).toEqual(["p2"]);
});
test("a denied location read is surfaced as incomplete coverage, not an empty location set", async () => {
  vi.spyOn(api, "get").mockImplementation(async (path) => {
    if (path === "gis/config/") return { data: { gis_enabled: true } };
    if (path === "housing-locations/current/") throw new Error("Denied");
    return {
      data: {
        results: path === "housing-units/" ? units : households,
        next: null,
      },
    };
  });
  const data = await loadPropertyData(new AbortController().signal);
  expect(data.locations).toBeNull();
  expect(data.locationError).toBe(true);
});
test("disabled GIS never calls the spatial location endpoint", async () => {
  const get = vi
    .spyOn(api, "get")
    .mockImplementation(async (path) =>
      path === "gis/config/"
        ? { data: { gis_enabled: false } }
        : { data: { results: [], next: null } },
    );
  expect(
    (await loadPropertyData(new AbortController().signal)).locations,
  ).toBeNull();
  expect(
    get.mock.calls.some(([path]) => path === "housing-locations/current/"),
  ).toBe(false);
});
