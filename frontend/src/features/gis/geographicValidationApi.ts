import { api } from "../../api";

export type GeographicClassification =
  | "INSIDE"
  | "OUTSIDE"
  | "UNCERTAIN"
  | "UNKNOWN";

export type EvidenceFreshness =
  | "NOT_VALIDATED"
  | "CURRENT"
  | "STALE"
  | "UNAVAILABLE";

export type GeographicEvidence = {
  id: string;
  operation_id: string;
  location_id: string;
  boundary_version_id: string | null;
  selection_revision: string;
  classification: GeographicClassification;
  reason: string;
  accuracy_m: string | null;
  accuracy_state: string;
  measurement_state: string;
  distance_to_boundary_m: string | null;
  algorithm_version: string;
  metric_policy_version: string;
  tolerance_policy_version: string;
  tolerance_m: string | null;
};

export type GeographicValidationSnapshot = {
  available: boolean;
  availability_reason: string | null;
  freshness: EvidenceFreshness;
  authoritative: boolean;
  location_id: string;
  current_location_id: string | null;
  selection_revision: string | null;
  stale_reasons: string[];
  evidence: GeographicEvidence | null;
};

export type GeographicValidationRequest = {
  expected_selection_revision: string;
  operation_id: string;
};

function endpoint(locationId: string) {
  return (
    `housing-locations/${encodeURIComponent(locationId)}/` +
    "geographic-validation/"
  );
}

export const geographicValidationApi = {
  async read(
    locationId: string,
    signal?: AbortSignal,
  ): Promise<GeographicValidationSnapshot> {
    const response =
      await api.get<GeographicValidationSnapshot>(
        endpoint(locationId),
        { signal },
      );

    return response.data;
  },

  async validate(
    locationId: string,
    payload: GeographicValidationRequest,
    signal?: AbortSignal,
  ): Promise<GeographicValidationSnapshot> {
    await api.get("auth/csrf/", { signal });

    const response =
      await api.post<GeographicValidationSnapshot>(
        endpoint(locationId),
        payload,
        { signal },
      );

    return response.data;
  },
};