/** Presentation only: date-only values never shift with browser timezone. */
export function formatResidentDate(value?: string): string {
  if (!value) return "Not recorded";
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== value)
    return "Not recorded";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

export function formatResidentTimestamp(value?: string): string {
  if (!value) return "Not recorded";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return formatResidentDate(value);
  const parsed = new Date(value);
  if (!Number.isFinite(+parsed)) return "Not recorded";
  const date = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Manila",
  }).format(parsed);
  const time = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Asia/Manila",
  }).format(parsed);
  return `${date}, ${time} PHT`;
}
