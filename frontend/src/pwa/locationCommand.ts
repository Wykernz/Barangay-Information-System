import { api } from "../api";

export type PendingLocationCommand = {
  operation_id: string;
  housing_unit: string;
  expected_location: string | null;
  coordinates: [number, number];
  source: string;
  collection_method: string;
  source_crs: "EPSG:4326";
  accuracy_m: string | null;
  queued_at: string;
};

export function prepareLocationCommand(input: {
  operationId: string;
  housingUnit: string;
  expectedLocation: string | null;
  longitude: number;
  latitude: number;
  source: string;
  collectionMethod: string;
  accuracy: string;
  queuedAt: string;
}): PendingLocationCommand {
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const { longitude, latitude } = input;
  const source = input.source.trim();
  const collectionMethod = input.collectionMethod.trim();
  const accuracy = input.accuracy.trim();
  if (!uuid.test(input.operationId))
    throw new Error("A valid operation ID is required.");
  if (
    !uuid.test(input.housingUnit) ||
    (input.expectedLocation !== null && !uuid.test(input.expectedLocation)) ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(latitude) ||
    longitude < -180 ||
    longitude > 180 ||
    latitude < -90 ||
    latitude > 90
  )
    throw new Error("Select a housing unit and valid WGS84 coordinates.");
  if (
    !source ||
    source.length > 200 ||
    !collectionMethod ||
    collectionMethod.length > 150
  )
    throw new Error(
      "Source and collection method are required within server limits.",
    );
  if (accuracy && !/^(0|[1-9]\d{0,5})(\.\d{1,2})?$/.test(accuracy))
    throw new Error(
      "Accuracy must be 0 to 999999.99 metres with at most two decimals.",
    );
  if (!Number.isFinite(Date.parse(input.queuedAt)))
    throw new Error("A valid capture time is required.");
  return {
    operation_id: input.operationId,
    housing_unit: input.housingUnit,
    expected_location: input.expectedLocation,
    coordinates: [longitude, latitude],
    source,
    collection_method: collectionMethod,
    source_crs: "EPSG:4326",
    accuracy_m: accuracy || null,
    queued_at: input.queuedAt,
  };
}

export async function uploadLocationCommand(
  command: PendingLocationCommand,
  signal?: AbortSignal,
) {
  if (signal?.aborted) throw new DOMException("Sync stopped.", "AbortError");
  if (signal) await api.get("auth/csrf/", { signal });
  else await api.get("auth/csrf/");
  const { queued_at: _queuedAt, ...payload } = command;
  const { data } = signal
    ? await api.post<{ id: string }>("housing-locations/", payload, { signal })
    : await api.post<{ id: string }>("housing-locations/", payload);
  return data;
}
