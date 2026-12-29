/** Simulated data exclusively for isolated browser tests; never served by BIMS. */
export const propertyIds = [1, 2, 3].map(
  (id) => `00000000-0000-4000-8000-00000000000${id}`,
);
const households = [1, 2].map((id) => ({
  id: `10000000-0000-4000-8000-00000000000${id}`,
  reference: `HH-SYNTHETIC-${id}`,
  label: `Synthetic linked household ${id}`,
  is_active: true,
  housing_unit: propertyIds[0],
  housing_label: "Synthetic property 1",
  house_number: "S-1",
  occupancy_conflict: false,
  location: null,
}));
const units = propertyIds.map((id, index) => ({
  id,
  reference: `HU-SYNTHETIC-${index + 1}`,
  label: `Synthetic property ${index + 1}`,
  house_number: `S-${index + 1}`,
  address_text: "Simulated browser fixture only",
  is_active: true,
  property_type: ["PRIVATE_HOME", "RENTAL_PROPERTY", "OTHER"][index],
}));
const locations = propertyIds.slice(0, 2).map((id, index) => ({
  id: `revision-${index}`,
  housing_unit: id,
  geometry: { type: "Point", coordinates: [index * 0.0001, index * 0.0001] },
  source: "Simulated browser fixture",
  collection_method: "Synthetic browser map selection",
  source_crs: "EPSG:4326",
  accuracy_m: null,
  verification_status: index ? "verified" : "unverified",
  superseded_by: null,
  created_at: "2026-01-01T00:00:00Z",
  verified_at: index ? "2026-01-02T00:00:00Z" : null,
}));
export const simulatedBoundary = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
            [-1, -1],
          ],
        ],
      },
    },
  ],
  metadata: {
    schema_version: 1,
    boundary_id: "simulated-browser",
    boundary_version: "test-v1",
    name: "Simulated browser boundary",
    status: "simulated",
    officially_verified: false,
    crs: "EPSG:4326",
    source_agency: "Synthetic test only",
    source_url: "https://example.test",
    source_date: null,
    source_version: null,
    licence: "Synthetic fixture",
    verified_by: null,
    verified_at: null,
    official_area_m2: null,
    calculated_area_m2: null,
    calculated_perimeter_m: null,
  },
};
export function propertyFixture(path, query) {
  if (path === "/api/v1/session/")
    return {
      username: "synthetic-property-check",
      display_name: "Synthetic GIS staff",
      health_only: false,
      managed: false,
      password_change_required: false,
      role: null,
      authorization_revision: null,
    };
  if (path === "/api/v1/gis/config/")
    return {
      center: [0, 0],
      zoom: 4,
      gis_enabled: true,
      can_edit: false,
      can_edit_properties: true,
      can_number_houses: false,
      default_provider: "none",
      boundary_url: "/maps/simulated-browser-boundary.geojson",
      providers: [],
    };
  if (path === "/api/v1/housing-locations/property-summary/")
    return {
      total: 3,
      active: 3,
      mapped: 2,
      unmapped: 1,
      verified: 1,
      pending: 1,
      rejected: 0,
      review: 0,
      mapping_percent: 67,
    };
  if (path === "/api/v1/housing-locations/registry-breakdown/")
    return {
      generated_at: "2026-12-04T00:00:00Z",
      snapshot_consistent: false,
      property_types: { "Private home": 3 },
      property_puroks: { "Not recorded": 3 },
      household_puroks: { "Not recorded": 2 },
      family_puroks: {},
      resident_puroks: {},
    };
  let results = [];
  if (path === "/api/v1/housing-units/") results = units;
  if (path === "/api/v1/gis/households/" || path === "/api/v1/households/")
    results = households;
  if (path === "/api/v1/housing-locations/current/") results = locations;
  if (path === "/api/v1/housing-locations/")
    results = [
      ...locations,
      {
        ...locations[0],
        id: "revision-older",
        source: "Synthetic older survey",
        collection_method: "Synthetic paper staging",
        accuracy_m: "12.00",
        superseded_by: locations[0].id,
        created_at: "2025-01-01T00:00:00Z",
      },
    ].filter(
      (row) =>
        !query.get("housing_unit") ||
        row.housing_unit === query.get("housing_unit"),
    );
  if (path === "/api/v1/families/") {
    const household = query.get("household");
    results = households
      .filter((h) => !household || h.id === household)
      .map((h) => ({
        id: `family-${h.id}`,
        household: h.id,
        label: `Synthetic family ${h.reference}`,
        is_active: true,
      }));
  }
  if (path === "/api/v1/household-memberships/") {
    const household = query.get("household");
    results = households
      .filter((h) => !household || h.id === household)
      .map((h) => ({
        id: `member-${h.id}`,
        household: h.id,
        resident: `resident-${h.id}`,
        valid_from: "2026-01-01",
        valid_to: null,
      }));
  }
  if (path.startsWith("/api/v1/residents/resident-"))
    return {
      id: path.split("/")[4],
      reference: "RES-SYNTHETIC",
      given_name: "Synthetic",
      family_name: "Member",
    };
  return { results, count: results.length, next: null, previous: null };
}
