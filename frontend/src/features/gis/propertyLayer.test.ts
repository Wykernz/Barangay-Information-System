// @vitest-environment jsdom
import { expect, test } from "vitest";
import { clusterProperties, outsideMask } from "./propertyLayer";
import { buildProperties } from "./properties";
import { parseBoundary } from "./boundary";

test("nearby markers group without duplicating properties or losing selection", () => {
  const rows = buildProperties({
    units: ["a", "b"].map((id) => ({
      id,
      reference: id,
      label: "Synthetic",
      house_number: "",
      address_text: "",
      property_type: "OTHER",
      is_active: true,
    })),
    households: [],
    locations: ["a", "b"].map((id) => ({
      id,
      housing_unit: id,
      geometry: { type: "Point", coordinates: [0, 0] },
      source: "Synthetic",
      accuracy_m: null,
      verification_status: "unverified",
      superseded_by: null,
      created_at: "",
      verified_at: null,
    })),
  });
  expect(
    clusterProperties(rows, () => ({ x: 10, y: 10 }), true, null),
  ).toHaveLength(1);
  const selectedGroup = clusterProperties(
    rows,
    () => ({ x: 10, y: 10 }),
    true,
    "b",
  );

  expect(selectedGroup).toHaveLength(1);
  expect(selectedGroup[0].map((row) => row.id)).toEqual(["b", "a"]);

  const acrossGridBoundary = clusterProperties(
    rows,
    (row) => ({
      x: row.id === "a" ? 47 : 49,
      y: 10,
    }),
    true,
    null,
  );

  expect(acrossGridBoundary).toHaveLength(1);

  const separated = clusterProperties(
    rows,
    (row) => ({
      x: row.id === "a" ? 10 : 110,
      y: 10,
    }),
    true,
    null,
  );

  expect(separated).toHaveLength(2);

  expect(
    selectedGroup
      .flat()
      .map((row) => row.id)
      .sort(),
  ).toEqual(["a", "b"]);
  expect(
    clusterProperties(rows, () => ({ x: 10, y: 10 }), false, null),
  ).toHaveLength(2);
  expect(rows.map((row) => row.id)).toEqual(["a", "b"]);
});
test("outside shading preserves inner rings and multiple polygons for even-odd drawing", () => {
  const ring = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 0],
  ];
  const geometry = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: { type: "MultiPolygon", coordinates: [[ring, ring], [ring]] },
      },
    ],
    metadata: {
      schema_version: 1,
      boundary_id: "synthetic",
      boundary_version: "v1",
      name: "Synthetic shading test",
      status: "simulated",
      officially_verified: false,
      crs: "EPSG:4326",
      source_agency: "Synthetic",
      source_url: "https://example.test",
      source_date: null,
      source_version: null,
      licence: "Synthetic",
      verified_by: null,
      verified_at: null,
      official_area_m2: null,
      calculated_area_m2: null,
      calculated_perimeter_m: null,
    },
  };
  const parsed = parseBoundary(geometry);
  expect(outsideMask(parsed).geometry.coordinates).toHaveLength(4);
  expect(parsed.features[0].geometry.type).toBe("MultiPolygon");
});
