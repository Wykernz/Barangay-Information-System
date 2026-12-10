import type { AuditEvent } from "./api";

/** An audit target does not grant access; destination APIs still authorize reads. */
export function auditRecordLink(
  event: Pick<AuditEvent, "target_type" | "target_id">,
): { to: string; label: string } | null {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      event.target_id,
    )
  )
    return null;
  const id = encodeURIComponent(event.target_id);
  switch (event.target_type) {
    case "profiling.resident":
      return { to: `/residents/${id}`, label: "View person record" };
    case "households.household":
      return { to: `/households/${id}`, label: "View household" };
    case "households.family":
      return { to: `/families?family=${id}`, label: "View family" };
    case "households.housingunit":
      return { to: `/housing/${id}`, label: "View housing unit" };
    default:
      return null;
  }
}
