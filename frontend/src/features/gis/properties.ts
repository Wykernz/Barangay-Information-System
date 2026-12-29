import { api } from "../../api";
import type {
  HouseholdLocation,
  MapConfiguration,
  MapHousehold,
  Position,
} from "./api";

export type PropertyUnit = {
  id: string;
  reference: string;
  label: string;
  house_number: string;
  address_text: string;
  purok_sitio?: string;
  property_type: string;
  building_use?: string;
  is_active: boolean;
};
export type LocationRevision = {
  id: string;
  housing_unit: string;
  geometry: { type: string; coordinates: number[] };
  source: string;
  collection_method?: string;
  source_crs?: string;
  accuracy_m: string | null;
  verification_status: string;
  superseded_by: string | null;
  created_at: string;
  verified_at: string | null;
};
export type MapProperty = PropertyUnit & {
  households: MapHousehold[];
  currentRevisionId: string | null;
  location: HouseholdLocation | null;
  locationState:
    "unknown" | "unmapped" | "conflict" | "invalid" | "mapped" | "rejected";
};
export type PropertyData = {
  configuration: MapConfiguration;
  units: PropertyUnit[];
  households: MapHousehold[];
  locations: LocationRevision[] | null;
  locationError: boolean;
};
export type ServerPropertySummary = {
  total: number;
  active: number;
  unmapped: number;
  mapped: number;
  verified: number;
  pending: number;
  rejected: number;
  review: number;
  mapping_percent: number | null;
};

export async function loadServerPropertySummary(signal: AbortSignal) {
  const { data } = await api.get<ServerPropertySummary>(
    "housing-locations/property-summary/",
    { signal },
  );
  return data;
}

export type CurrentPropertyLocation = {
  count: number;
  revision: LocationRevision | null;
};

export async function loadCurrentPropertyLocation(
  propertyId: string,
): Promise<CurrentPropertyLocation> {
  const { data } = await api.get<{
    count: number;
    results: LocationRevision[];
  }>("housing-locations/current/", {
    params: { housing_unit: propertyId, page: 1 },
  });
  return {
    count: data.count,
    revision: data.count === 1 ? (data.results[0] ?? null) : null,
  };
}

export function revisionCoordinates(revision: LocationRevision | null): string {
  const coordinates = revision?.geometry?.coordinates;
  if (
    revision?.geometry?.type !== "Point" ||
    !Array.isArray(coordinates) ||
    coordinates.length !== 2 ||
    !coordinates.every(Number.isFinite) ||
    Math.abs(coordinates[0]) > 180 ||
    Math.abs(coordinates[1]) > 90
  )
    return "Unavailable";
  return `${coordinates[1].toFixed(6)}, ${coordinates[0].toFixed(6)}`;
}

export async function readPages<T>(
  path: string,
  signal: AbortSignal,
  params: Record<string, string> = {},
) {
  const rows: T[] = [];
  for (let page = 1; ; page++) {
    signal.throwIfAborted();
    const { data } = await api.get<{ results: T[]; next: string | null }>(
      path,
      { params: { ...params, page }, signal },
    );
    signal.throwIfAborted();
    rows.push(...data.results);
    if (!data.next) return rows;
  }
}
export async function loadPropertyData(
  signal: AbortSignal,
): Promise<PropertyData> {
  const { data: configuration } = await api.get<MapConfiguration>(
    "gis/config/",
    { signal },
  );
  const [units, households, locationResult] = await Promise.all([
    readPages<PropertyUnit>("housing-units/", signal),
    readPages<MapHousehold>("gis/households/", signal, {
      page_size: "200",
    }),
    configuration.gis_enabled
      ? readPages<LocationRevision>("housing-locations/current/", signal, {
          page_size: "200",
        })
          .then((locations) => ({ locations, locationError: false }))
          .catch(() => {
            signal.throwIfAborted();
            return { locations: null, locationError: true };
          })
      : Promise.resolve({ locations: null, locationError: false }),
  ]);
  signal.throwIfAborted();
  return { configuration, units, households, ...locationResult };
}
export const propertyMapUrl = (id: string) =>
  `/gis/properties?property=${encodeURIComponent(id)}`;

export async function savePropertyLocation(
  property: MapProperty,
  position: Position,
  source: string,
  accuracy: string,
  collectionMethod = "Staff map selection",
  operationId?: string,
) {
  if (
    !property.is_active ||
    ["unknown", "conflict"].includes(property.locationState)
  ) {
    throw new Error(
      "Refresh or resolve the property location before saving.",
    );
  }
  await api.get("auth/csrf/");
  return (
    await api.post<LocationRevision>("housing-locations/", {
      housing_unit: property.id,
      coordinates: [position.longitude, position.latitude],
      expected_location: property.currentRevisionId,
      source: source.trim(),
      collection_method: collectionMethod,
      source_crs: "EPSG:4326",
      accuracy_m: accuracy.trim() || null,
      ...(operationId ? { operation_id: operationId } : {}),
    })
  ).data;
}

export async function verifyPropertyLocation(revisionId: string) {
  await api.get("auth/csrf/");
  return (
    await api.post<LocationRevision>(
      `housing-locations/${encodeURIComponent(revisionId)}/verify/`,
    )
  ).data;
}

export function buildProperties(
  data: Pick<PropertyData, "units" | "households" | "locations">,
): MapProperty[] {
  const linked = new Map<string, MapHousehold[]>();
  const linkedIds = new Map<string, Set<string>>();

  for (const household of data.households) {
    if (!household.housing_unit) continue;

    const unitId = household.housing_unit;
    const rows = linked.get(unitId) ?? [];
    const ids = linkedIds.get(unitId) ?? new Set<string>();

    if (!ids.has(household.id)) {
      ids.add(household.id);
      rows.push(household);
    }

    linked.set(unitId, rows);
    linkedIds.set(unitId, ids);
  }
  const revisions = new Map<string, LocationRevision[]>();
  const revisionIds = new Map<string, Set<string>>();

  for (const revision of data.locations ?? []) {
    if (revision.superseded_by !== null) continue;

    const unitId = revision.housing_unit;
    const rows = revisions.get(unitId) ?? [];
    const ids = revisionIds.get(unitId) ?? new Set<string>();

    if (!ids.has(revision.id)) {
      ids.add(revision.id);
      rows.push(revision);
    }

    revisions.set(unitId, rows);
    revisionIds.set(unitId, ids);
  }
  return [...new Map(data.units.map((unit) => [unit.id, unit])).values()].map(
    (unit) => {
      const rows = revisions.get(unit.id) ?? [];
      const revision = rows[0];
      let locationState: MapProperty["locationState"] =
        data.locations === null
          ? "unknown"
          : rows.length > 1
            ? "conflict"
            : "unmapped";
      let location: HouseholdLocation | null = null;
      if (data.locations !== null && rows.length === 1) {
        const coordinates = revision.geometry?.coordinates;
        if (
          revision.geometry?.type !== "Point" ||
          !Array.isArray(coordinates) ||
          coordinates.length !== 2 ||
          !coordinates.every(Number.isFinite) ||
          Math.abs(coordinates[0]) > 180 ||
          Math.abs(coordinates[1]) > 90
        )
          locationState = "invalid";
        else if (revision.verification_status === "rejected")
          locationState = "rejected";
        else if (
          !["verified", "unverified"].includes(revision.verification_status)
        )
          locationState = "invalid";
        else {
          locationState = "mapped";
          location = {
            id: revision.id,
            longitude: coordinates[0],
            latitude: coordinates[1],
            source: revision.source,
            accuracy_m: revision.accuracy_m,
            verification_status: revision.verification_status,
          };
        }
      }
      return {
        ...unit,
        households: linked.get(unit.id) ?? [],
        currentRevisionId: rows.length === 1 ? revision.id : null,
        locationState,
        location,
      };
    },
  );
}
export function propertySummary(
  properties: MapProperty[],
  locationsAvailable = true,
) {
  const complete =
    locationsAvailable &&
    properties.every((row) => row.locationState !== "unknown");
  const mapped = properties.filter(
    (row) => row.locationState === "mapped",
  ).length;
  // A recorded revision may still be rejected, invalid or conflicting.
  // Count properties once; this does not make their coordinates usable on a map.
  const recorded = properties.filter(
    (row) => !["unknown", "unmapped"].includes(row.locationState),
  ).length;
  return {
    recorded: complete ? recorded : null,
    recordedPercent:
      complete && properties.length
        ? Math.round((100 * recorded) / properties.length)
        : null,
    types: properties.reduce(
      (counts, row) => {
        const label = PROPERTY_TYPES[row.property_type] ?? "Not recorded";
        counts[label] = (counts[label] ?? 0) + 1;
        return counts;
      },
      {} as Record<string, number>,
    ),
    total: properties.length,
    active: properties.filter((row) => row.is_active).length,
    withoutHousehold: properties.filter((row) => !row.households.length).length,
    households: new Set(
      properties.flatMap((row) => row.households.map((h) => h.id)),
    ).size,
    mapped: complete ? mapped : null,
    verified: complete
      ? properties.filter(
          (row) => row.location?.verification_status === "verified",
        ).length
      : null,
    pending: complete
      ? properties.filter(
          (row) => row.location?.verification_status === "unverified",
        ).length
      : null,
    unmapped: complete
      ? properties.filter((row) => row.locationState === "unmapped").length
      : null,
    rejected: complete
      ? properties.filter((row) => row.locationState === "rejected").length
      : null,
    review: complete
      ? properties.filter((row) =>
          ["conflict", "invalid"].includes(row.locationState),
        ).length
      : null,
    percent:
      complete && properties.length
        ? Math.round((100 * mapped) / properties.length)
        : null,
  };
}
export const PROPERTY_TYPES: Record<string, string> = {
  PRIVATE_HOME: "Private home",
  RENTAL_PROPERTY: "Rental property",
  BOARDING_HOUSE: "Boarding house",
  OTHER: "Other",
};
export function filterProperties(
  rows: MapProperty[],
  filters: {
    search: string;
    status: string;
    type: string;
    location: string;
    linked: string;
    purok?: string;
  },
) {
  const search = filters.search.trim().toLowerCase();
  return rows.filter(
    (row) =>
      (filters.status === "all" ||
        row.is_active === (filters.status === "active")) &&
      (filters.type === "all" || row.property_type === filters.type) &&
      (filters.location === "all" ||
        row.locationState === filters.location ||
        row.location?.verification_status === filters.location) &&
      (filters.linked === "all" ||
        Boolean(row.households.length) === (filters.linked === "linked")) &&
      (!filters.purok ||
        filters.purok === "all" ||
        (row.purok_sitio?.trim() || "Not recorded") === filters.purok) &&
      [
        row.reference,
        row.label,
        row.house_number,
        row.address_text,
        row.purok_sitio,
        ...row.households.flatMap((h) => [h.label, h.reference]),
      ].some((value) => value?.toLowerCase().includes(search)),
  );
}
