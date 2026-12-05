import { api } from "../api";

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Cache revision IDs only, scoped to housing units already prepared offline. */
export async function loadPreparedLocationRevisions(
  housingUnitIds: string[],
  signal: AbortSignal,
): Promise<Record<string, string>> {
  const allowed = new Set(housingUnitIds.filter((id) => uuid.test(id)));
  if (!allowed.size) return {};
  const revisions: Record<string, string> = {};
  const ambiguous = new Set<string>();
  for (let page = 1; page <= 1000; page++) {
    const { data } = await api.get<{
      results: Array<{ id: string; housing_unit: string }>;
      next: string | null;
    }>("housing-locations/current/", { params: { page }, signal });
    if (!Array.isArray(data.results))
      throw new Error("Current location revision response is invalid.");
    for (const row of data.results) {
      if (!allowed.has(row.housing_unit) || !uuid.test(row.id)) continue;
      if (ambiguous.has(row.housing_unit)) continue;
      if (revisions[row.housing_unit]) {
        delete revisions[row.housing_unit];
        ambiguous.add(row.housing_unit);
      } else {
        revisions[row.housing_unit] = row.id;
      }
    }
    if (!data.next) return revisions;
  }
  throw new Error("Current location revision list exceeded the page limit.");
}
