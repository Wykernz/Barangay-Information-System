import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { boundaryLabel, parseBoundary } from "./boundary";

// Simulated square; never used as official or runtime geographic data.
export const syntheticBoundary = () => ({
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 0],
          ],
        ],
      },
    },
  ],
  metadata: {
    schema_version: 1,
    boundary_id: "synthetic",
    boundary_version: "test-v1",
    name: "Simulated boundary",
    status: "simulated",
    officially_verified: false,
    crs: "EPSG:4326",
    source_agency: "Synthetic test fixture",
    source_url: "https://example.test/boundary",
    source_date: "2026-01-01",
    source_version: null,
    licence: "Synthetic only",
    verified_by: null,
    verified_at: null,
    official_area_m2: null,
    calculated_area_m2: null,
    calculated_perimeter_m: null,
  },
});
test("bundled boundary retains indicative provenance and unknown measurements", () => {
  const data = parseBoundary(
    JSON.parse(
      readFileSync(
        new URL("../../../public/maps/payahan.geojson", import.meta.url),
        "utf8",
      ),
    ),
  );
  expect(data.metadata.status).toBe("indicative");
  expect(data.metadata.officially_verified).toBe(false);
  expect(data.metadata.official_area_m2).toBeNull();
  expect(boundaryLabel(data.metadata)).toContain(
    "Official verification pending",
  );
});
test("accepts Polygon and MultiPolygon and keeps legal and calculated areas distinct", () => {
  const data = syntheticBoundary();
  expect(parseBoundary(data).metadata.calculated_area_m2).toBeNull();
  const multi = structuredClone(data) as unknown as Record<string, unknown>;
  multi.features = [
    {
      type: "Feature",
      properties: {},
      geometry: {
        type: "MultiPolygon",
        coordinates: [data.features[0].geometry.coordinates],
      },
    },
  ];
  expect(parseBoundary(multi).features[0].geometry.type).toBe("MultiPolygon");
});
test.each([
  "missing-version",
  "wrong-crs",
  "unclosed",
  "out-of-range",
  "bad-date",
  "fake-verification",
  "unknown-schema",
])("rejects %s", (failure) => {
  const data = syntheticBoundary();
  if (failure === "missing-version") data.metadata.boundary_version = "";
  if (failure === "wrong-crs") data.metadata.crs = "EPSG:3857";
  if (failure === "unclosed")
    data.features[0].geometry.coordinates[0][3] = [0, 1];
  if (failure === "out-of-range")
    data.features[0].geometry.coordinates[0][1] = [181, 0];
  if (failure === "bad-date") data.metadata.source_date = "2026-02-30";
  if (failure === "fake-verification") {
    data.metadata.status = "verified";
    data.metadata.officially_verified = true;
  }
  if (failure === "unknown-schema") data.metadata.schema_version = 2;
  expect(() => parseBoundary(data)).toThrow();
});
test("accepts recorded verification evidence without promoting indicative data", () => {
  const data = syntheticBoundary();
  const verified = {
    ...data,
    metadata: {
      ...data.metadata,
      status: "verified",
      officially_verified: true,
      verified_by: "Synthetic reviewer",
      verified_at: "2026-01-02T01:00:00Z",
    },
  };
  expect(boundaryLabel(parseBoundary(verified).metadata)).toContain(
    "Verified boundary",
  );
});
