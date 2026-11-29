import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";

export type BoundaryMetadata = {
  schema_version: 1;
  boundary_id: string;
  boundary_version: string;
  name: string;
  status: "verified" | "indicative" | "unverified" | "simulated";
  officially_verified: boolean;
  crs: "EPSG:4326";
  source_agency: string;
  source_url: string;
  source_date: string | null;
  source_version: string | null;
  licence: string;
  verified_by: string | null;
  verified_at: string | null;
  official_area_m2: number | null;
  calculated_area_m2: number | null;
  calculated_perimeter_m: number | null;
};
export type Boundary = FeatureCollection<Polygon | MultiPolygon> & {
  metadata: BoundaryMetadata;
};
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;
const isoDate = (value: unknown) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
function validRing(ring: unknown): boolean {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  const positions = ring.every(
    (p) =>
      Array.isArray(p) &&
      p.length === 2 &&
      p.every((n) => typeof n === "number" && Number.isFinite(n)) &&
      p[0] >= -180 &&
      p[0] <= 180 &&
      p[1] >= -90 &&
      p[1] <= 90,
  );
  return (
    positions && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]
  );
}
function validPolygon(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every(validRing);
}

/** Structural/provenance validation only, not official verification or topology approval. */
export function parseBoundary(value: unknown): Boundary {
  const fail = () => {
    throw new Error("Boundary data or versioned provenance is invalid.");
  };
  if (
    !object(value) ||
    value.type !== "FeatureCollection" ||
    !Array.isArray(value.features) ||
    value.features.length === 0 ||
    !object(value.metadata)
  )
    return fail();
  const metadata = value.metadata;
  if (
    metadata.schema_version !== 1 ||
    metadata.crs !== "EPSG:4326" ||
    ![
      "boundary_id",
      "boundary_version",
      "name",
      "source_agency",
      "source_url",
      "licence",
    ].every((key) => text(metadata[key])) ||
    !["verified", "indicative", "unverified", "simulated"].includes(
      String(metadata.status),
    )
  )
    return fail();
  try {
    if (new URL(String(metadata.source_url)).protocol !== "https:")
      return fail();
  } catch {
    return fail();
  }
  if (metadata.source_date !== null && !isoDate(metadata.source_date))
    return fail();
  if (metadata.source_version !== null && !text(metadata.source_version))
    return fail();
  if (metadata.officially_verified !== (metadata.status === "verified"))
    return fail();
  if (metadata.status === "verified") {
    if (
      !text(metadata.verified_by) ||
      !text(metadata.verified_at) ||
      !/^\d{4}-\d{2}-\d{2}T/.test(metadata.verified_at) ||
      !Number.isFinite(Date.parse(metadata.verified_at)) ||
      !isoDate(metadata.source_date)
    )
      return fail();
  } else if (metadata.verified_by !== null || metadata.verified_at !== null)
    return fail();
  for (const key of [
    "official_area_m2",
    "calculated_area_m2",
    "calculated_perimeter_m",
  ]) {
    const number = metadata[key];
    if (
      number !== null &&
      (typeof number !== "number" || !Number.isFinite(number) || number < 0)
    )
      return fail();
  }
  for (const feature of value.features) {
    if (
      !object(feature) ||
      feature.type !== "Feature" ||
      !object(feature.geometry)
    )
      return fail();
    const { type, coordinates } = feature.geometry;
    if (type === "Polygon") {
      if (!validPolygon(coordinates)) return fail();
    } else if (type === "MultiPolygon") {
      if (
        !Array.isArray(coordinates) ||
        coordinates.length === 0 ||
        !coordinates.every(validPolygon)
      )
        return fail();
    } else return fail();
  }
  return value as unknown as Boundary;
}

export function boundaryLabel(metadata: BoundaryMetadata) {
  return metadata.status === "verified"
    ? "Verified boundary · Review recorded"
    : metadata.status === "simulated"
      ? "Simulated boundary · Development only"
      : `${metadata.status === "indicative" ? "Indicative" : "Unverified"} boundary · Official verification pending`;
}
