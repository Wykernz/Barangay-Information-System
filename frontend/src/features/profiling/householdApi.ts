import axios from "axios";
import { api } from "../../api";
import {
  formatRateLimitMessage,
  getRateLimitWaitSeconds,
} from "../../rateLimit";
import type { RecordRow } from "../../demo/catalog";
import type { Membership, Occupancy } from "./model";

export async function loadFamilies(signal: AbortSignal) {
  const rows: { id: string; householdId: string; label: string }[] = [];
  for (let page = 1; ; page++) {
    const { data } = await api.get<{
      results: {
        id: string;
        household: string;
        label: string;
        is_active: boolean;
      }[];
      next: string | null;
    }>("families/", { params: { page }, signal });
    rows.push(
      ...data.results
        .filter((f) => f.is_active)
        .map((f) => ({ id: f.id, householdId: f.household, label: f.label })),
    );
    if (!data.next) return rows;
  }
}

type HouseholdResponse = Record<string, unknown> & {
  id: string;
  reference: string;
  label?: string;
  purok_sitio?: string;
  established_on?: string | null;
  water_source?: string | null;
  sanitation_type?: string | null;
  is_active?: boolean;
};

function fromBackendWater(value: unknown): string {
  if (value === "LEVEL_III") return "Piped water";
  if (value === "LEVEL_II") return "Communal faucet";
  if (value === "LEVEL_I") return "Deep well";
  return "Not recorded";
}

function toBackendWater(value: string | undefined): string | null {
  if (!value || value === "Not recorded") return null;
  if (value === "Piped water") return "LEVEL_III";
  if (value === "Communal faucet") return "LEVEL_II";
  return "LEVEL_I";
}

function fromBackendSanitation(value: unknown): string {
  if (value === "FLUSH_SEPTIC") return "Yes";
  if (value === "NONE") return "None";
  return "Not recorded";
}

function toBackendSanitation(value: string | undefined): string | null {
  if (value === "Yes") return "FLUSH_SEPTIC";
  if (value === "None") return "NONE";
  return null;
}

function toRow(data: HouseholdResponse): RecordRow {
  const active = data.is_active !== false;
  return {
    id: data.id,
    personId: data.reference,
    _storage: "database",
    name: String(data.label ?? ""),
    purok: String(data.purok_sitio ?? "") || "Not recorded",
    surveyDate: String(data.established_on ?? ""),
    waterSupply: fromBackendWater(data.water_source),
    septicTank: fromBackendSanitation(data.sanitation_type),
    _waterSource: String(data.water_source ?? ""),
    _sanitationType: String(data.sanitation_type ?? ""),
    status: active ? "Active" : "Inactive",
    archived: active ? "false" : "true",
    head: "Unassigned",
    housing: "Unassigned",
  };
}

export async function loadHouseholds(
  signal: AbortSignal,
): Promise<RecordRow[]> {
  const rows: RecordRow[] = [];
  let page = 1;
  for (;;) {
    const { data } = await api.get<{
      results: HouseholdResponse[];
      next: string | null;
    }>("households/", { params: { page }, signal });
    rows.push(...data.results.map(toRow));
    if (!data.next) return rows;
    page++;
  }
}

export async function persistHousehold(row: RecordRow): Promise<RecordRow> {
  await api.get("auth/csrf/");
  const active = row.archived !== "true" && row.status !== "Inactive";
  const payload = {
    label: (row.name ?? "").trim(),
    purok_sitio: row.purok && row.purok !== "Not recorded" ? row.purok : "",
    established_on: row.surveyDate || null,
    water_source:
      row.waterSupply === fromBackendWater(row._waterSource)
        ? row._waterSource || null
        : toBackendWater(row.waterSupply),
    sanitation_type:
      row.septicTank === fromBackendSanitation(row._sanitationType)
        ? row._sanitationType || null
        : toBackendSanitation(row.septicTank),
    is_active: active,
  };
  const response =
    row._storage === "database"
      ? await api.patch<HouseholdResponse>(`households/${row.id}/`, payload)
      : await api.post<HouseholdResponse>("households/", payload);
  return toRow(response.data);
}

export function householdError(error: unknown): string {
  if (axios.isAxiosError(error) && error.response?.status === 404)
    return "The household API route is missing from the backend serving this page. No household was saved.";
  if (axios.isAxiosError(error) && error.response?.status === 401)
    return "Your staff session expired. Sign in again, then retry saving the household.";
  if (axios.isAxiosError(error) && error.response?.status === 403)
    return "Your account is not permitted to add or edit household records.";
  if (axios.isAxiosError(error) && error.response?.status === 429)
    return formatRateLimitMessage(getRateLimitWaitSeconds(error), "registry");
  if (axios.isAxiosError(error) && !error.response)
    return "The BIMS backend could not be reached. Start Django and check the frontend API proxy. No household was saved.";
  if (
    axios.isAxiosError(error) &&
    error.response?.data &&
    typeof error.response.data === "object"
  ) {
    return Object.entries(error.response.data)
      .map(
        ([field, message]) =>
          `${field}: ${Array.isArray(message) ? message.join(" ") : String(message)}`,
      )
      .join(" ");
  }
  return "Household could not be saved. Check your connection and try again.";
}

type HousingUnitResponse = {
  id: string;
  reference: string;
  label: string;
  house_number?: string;
  address_text?: string;
  property_type?: string;
  building_use?: string;
  is_active?: boolean;
};

export async function loadHousingUnits(
  signal: AbortSignal,
): Promise<RecordRow[]> {
  const rows: RecordRow[] = [];
  let page = 1;
  for (;;) {
    const { data } = await api.get<{
      results: HousingUnitResponse[];
      next: string | null;
    }>("housing-units/", { params: { page }, signal });
    rows.push(
      ...data.results.map((item) => ({
        id: item.id,
        personId: item.reference,
        _storage: "database",
        name: item.label,
        houseNumber: item.house_number ?? "",
        buildingUse: item.building_use ?? "Not recorded",
        status: item.is_active === false ? "Inactive" : "Active",
        archived: item.is_active === false ? "true" : "false",
      })),
    );
    if (!data.next) return rows;
    page++;
  }
}

type MembershipResponse = {
  family?: string | null;
  id: string;
  resident: string;
  household: string;
  relationship: string;
  is_head: boolean;
  valid_from: string;
  valid_to: string | null;
};

function toMembership(item: MembershipResponse): Membership {
  return {
    id: item.id,
    residentId: item.resident,
    householdId: item.household,
    relationship: item.relationship || "Member",
    start: item.valid_from,
    end: item.valid_to,
    head: item.is_head,
    familyId: item.family ?? undefined,
  };
}

export async function loadMemberships(
  signal: AbortSignal,
): Promise<Membership[]> {
  const rows: Membership[] = [];
  let page = 1;
  for (;;) {
    const { data } = await api.get<{
      results: MembershipResponse[];
      next: string | null;
    }>("household-memberships/", { params: { page }, signal });
    rows.push(...data.results.map(toMembership));
    if (!data.next) return rows;
    page++;
  }
}

type OccupancyResponse = {
  id: string;
  household: string;
  housing_unit: string;
  valid_from: string;
  valid_to: string | null;
};

function toOccupancy(item: OccupancyResponse): Occupancy {
  return {
    id: item.id,
    householdId: item.household,
    unitId: item.housing_unit,
    start: item.valid_from,
    end: item.valid_to,
  };
}

export async function loadOccupancies(
  signal: AbortSignal,
): Promise<Occupancy[]> {
  const rows: Occupancy[] = [];
  let page = 1;
  for (;;) {
    const { data } = await api.get<{
      results: OccupancyResponse[];
      next: string | null;
    }>("household-occupancies/", { params: { page }, signal });
    rows.push(...data.results.map(toOccupancy));
    if (!data.next) return rows;
    page++;
  }
}

export async function assignHouseholdMember(params: {
  familyId?: string;
  householdId: string;
  residentId: string;
  relationship: string;
  isHead: boolean;
  effectiveDate: string;
}): Promise<Membership> {
  await api.get("auth/csrf/");
  const { data } = await api.post<MembershipResponse>(
    `households/${encodeURIComponent(params.householdId)}/members/`,
    {
      resident: params.residentId,
      family: params.familyId || null,
      relationship: params.relationship,
      occupancy_type: "FAMILY_MEMBER",
      is_head: params.isHead,
      effective_date: params.effectiveDate,
    },
  );
  return toMembership(data);
}

export async function transferHouseholdMember(params: {
  membershipId: string;
  destinationHouseholdId: string;
  relationship: string;
  isHead: boolean;
  effectiveDate: string;
}): Promise<{ ended: Membership; created: Membership }> {
  await api.get("auth/csrf/");
  const { data } = await api.post<{
    ended_membership: MembershipResponse;
    created_membership: MembershipResponse;
  }>(
    `household-memberships/${encodeURIComponent(params.membershipId)}/transfer/`,
    {
      destination_household: params.destinationHouseholdId,
      relationship: params.relationship,
      occupancy_type: "FAMILY_MEMBER",
      is_head: params.isHead,
      effective_date: params.effectiveDate,
    },
  );
  return {
    ended: toMembership(data.ended_membership),
    created: toMembership(data.created_membership),
  };
}

export async function endHouseholdMember(params: {
  membershipId: string;
  effectiveDate: string;
}): Promise<Membership> {
  await api.get("auth/csrf/");
  const { data } = await api.post<MembershipResponse>(
    `household-memberships/${encodeURIComponent(params.membershipId)}/end/`,
    { effective_date: params.effectiveDate },
  );
  return toMembership(data);
}

export async function reassignHouseholdFamily(
  membershipId: string,
  familyId: string | undefined,
  effectiveDate: string,
) {
  await api.get("auth/csrf/");
  const { data } = await api.post<{
    ended_membership: MembershipResponse;
    created_membership: MembershipResponse;
  }>(`household-memberships/${encodeURIComponent(membershipId)}/family/`, {
    family: familyId || null,
    effective_date: effectiveDate,
  });
  return {
    ended: toMembership(data.ended_membership),
    created: toMembership(data.created_membership),
  };
}

export async function moveHouseholdUnit(params: {
  householdId: string;
  unitId: string;
  effectiveDate: string;
}): Promise<{ ended: Occupancy | null; created: Occupancy }> {
  await api.get("auth/csrf/");
  const { data } = await api.post<{
    ended_occupancy: OccupancyResponse | null;
    created_occupancy: OccupancyResponse;
  }>(`households/${encodeURIComponent(params.householdId)}/move/`, {
    housing_unit: params.unitId,
    effective_date: params.effectiveDate,
  });
  return {
    ended: data.ended_occupancy ? toOccupancy(data.ended_occupancy) : null,
    created: toOccupancy(data.created_occupancy),
  };
}
