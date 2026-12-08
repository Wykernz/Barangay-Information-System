export type GeographicValidationState =
  "INSIDE" | "OUTSIDE" | "UNCERTAIN" | "UNKNOWN";

const labels: Record<GeographicValidationState, string> = {
  INSIDE: "Inside barangay boundary",
  OUTSIDE: "Outside barangay boundary",
  UNCERTAIN: "GPS accuracy overlaps boundary",
  UNKNOWN: "Geographic validation unavailable",
};

// Only pass a state supplied by an authorized authoritative API. The current
// location API has no such field; callers intentionally use the unavailable state.
export default function GeographicValidationStatus({
  state,
  pending = false,
}: {
  state?: GeographicValidationState;
  pending?: boolean;
}) {
  return (
    <p className="geographic-validation">
      Geographic validation:{" "}
      {pending ? "Pending validation" : labels[state ?? "UNKNOWN"]}. Staff
      verification is separate. The indicative map does not determine residency
      or jurisdiction.
    </p>
  );
}
