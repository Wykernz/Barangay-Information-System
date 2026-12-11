import { api } from "../../api";

export type BoundaryStatus = {
  available: boolean;
  reason: string | null;
  selection_revision: string | null;
  boundary_version_id: string | null;
  version: string | null;
  geometry_digest: string | null;
};

export async function loadBoundaryStatus(signal: AbortSignal) {
  const { data } = await api.get<BoundaryStatus>("gis/boundary-status/", {
    signal,
  });
  return data;
}

const reasons: Record<string, string> = {
  SCOPE_NOT_CONFIGURED: "The authoritative barangay scope is not configured.",
  MISSING_SELECTION: "No authoritative boundary has been selected.",
  MISSING_BOUNDARY: "No approved boundary is active.",
  BOUNDARY_NOT_APPROVED:
    "The selected boundary is not approved for this scope.",
  UNSUPPORTED_POLICY: "The selected boundary policy is not supported.",
  MISSING_TOLERANCE_POLICY: "The required tolerance policy is missing.",
  INVALID_TOLERANCE_POLICY: "The tolerance policy is invalid.",
};

export function boundaryStatusLabel(status: BoundaryStatus): string {
  if (status.available && status.version) {
    return `Authoritative boundary active: version ${status.version}.`;
  }
  return reasons[status.reason ?? ""] ?? "Authoritative boundary unavailable.";
}
