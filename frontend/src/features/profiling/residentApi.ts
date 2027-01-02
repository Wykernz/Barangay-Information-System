import axios from "axios";
import { api } from "../../api";
import {
  formatRateLimitMessage,
  getRateLimitWaitSeconds,
} from "../../rateLimit";
import type { RecordRow } from "../../demo/catalog";

export const residentFields = {
  firstName: "given_name",
  middleName: "middle_name",
  surname: "family_name",
  suffix: "suffix",
  birthdate: "birth_date",
  sex: "sex",
  civilStatus: "civil_status",
  nationality: "nationality",
  placeOfBirth: "place_of_birth",
  contactNumber: "contact_number",
  email: "email",
  residencyClassification: "residency_classification",
  residencyStatus: "residency_status",
  recordStatus: "record_status",
  purok: "purok",
} as const;

type ResidentResponse = Record<string, unknown> & {
  id: string;
  reference: string;
};

function toRow(data: ResidentResponse): RecordRow {
  const row: RecordRow = {
    id: data.id,
    personId: data.reference,
    _storage: "database",
    registrationDate: String(data.created_at),
    photoUrl: String(data.photo_url ?? ""),
    archived: data.is_archived ? "true" : "false",
    status: data.verification_status === "verified" ? "Verified" : "Unverified",
  };

  for (const [key, field] of Object.entries(residentFields))
    row[key] = String(data[field] ?? "");

  row.name = [row.firstName, row.middleName, row.surname, row.suffix]
    .filter(Boolean)
    .join(" ");

  return row;
}

export type ResidentFilterOptions = {
  puroks: string[];
  recordStatuses: string[];
};

function isFilterOptionList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) => typeof item === "string" && item.trim().length > 0,
    ) &&
    new Set(value).size === value.length
  );
}

export async function loadResidentFilterOptions(
  signal: AbortSignal,
): Promise<ResidentFilterOptions> {
  signal.throwIfAborted();

  const { data } = await api.get<unknown>(
    "residents/filter-options/",
    { signal },
  );

  signal.throwIfAborted();

  if (
    !data ||
    typeof data !== "object" ||
    !("puroks" in data) ||
    !("record_statuses" in data) ||
    !isFilterOptionList(data.puroks) ||
    !isFilterOptionList(data.record_statuses)
  ) {
    throw new Error("Invalid resident filter options response.");
  }

  return {
    puroks: data.puroks,
    recordStatuses: data.record_statuses,
  };
}

export type ResidentPageQuery = {
  page: number;
  pageSize?: number;
  search?: string;
  includeArchived?: boolean;
  residencyClassification?: string;
  recordStatus?: string;
  purok?: string;
  category?: string;
};

export type ResidentPageResult = {
  rows: RecordRow[];
  count: number;
  page: number;
  pageSize: number;
  hasNext: boolean;
  hasPrevious: boolean;
};

export async function loadResidentPage(
  query: ResidentPageQuery,
  signal: AbortSignal,
): Promise<ResidentPageResult> {
  const pageSize = query.pageSize ?? 10;

  if (
    !Number.isSafeInteger(query.page) ||
    query.page < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  ) {
    throw new Error("Invalid resident directory pagination.");
  }

  const params: Record<string, string | number | boolean> = {
    page: query.page,
    page_size: pageSize,
  };

  const search = query.search?.trim();

  if (search) params.search = search;

  if (!query.includeArchived) {
    params.is_archived = false;
  }

  if (query.residencyClassification) {
    const classification = query.residencyClassification;

    if (
      classification === "Resident" ||
      classification === "RESIDENT"
    ) {
      params.residency_classification = "RESIDENT";
    } else if (
      classification === "Non-resident" ||
      classification === "NON_RESIDENT"
    ) {
      params.residency_classification = "NON_RESIDENT";
    } else {
      throw new Error("Invalid residency classification filter.");
    }
  }

  if (query.recordStatus) {
    params.record_status = query.recordStatus;
  }

  if (query.purok) {
    params.purok = query.purok;
  }

  if (query.category) {
    params.category = query.category;
  }

  signal.throwIfAborted();

  const { data } = await api.get<{
    count: number;
    next: string | null;
    previous: string | null;
    results: ResidentResponse[];
  }>("residents/", { params, signal });

  signal.throwIfAborted();

  if (
    !data ||
    !Number.isSafeInteger(data.count) ||
    data.count < 0 ||
    !Array.isArray(data.results) ||
    data.results.length > pageSize ||
    data.results.length > data.count ||
    (data.next !== null && typeof data.next !== "string") ||
    (data.previous !== null && typeof data.previous !== "string")
  ) {
    throw new Error("Invalid resident directory response.");
  }

  const ids = new Set<string>();

  for (const resident of data.results) {
    if (
      !resident ||
      typeof resident.id !== "string" ||
      !resident.id ||
      typeof resident.reference !== "string" ||
      typeof resident.is_archived !== "boolean" ||
      ids.has(resident.id)
    ) {
      throw new Error("Invalid resident directory record.");
    }

    ids.add(resident.id);
  }

  return {
    rows: data.results.map(toRow),
    count: data.count,
    page: query.page,
    pageSize,
    hasNext: data.next !== null,
    hasPrevious: data.previous !== null,
  };
}

export async function loadResidentById(
  residentId: string,
  signal: AbortSignal,
): Promise<RecordRow> {
  if (!residentId.trim()) {
    throw new Error("Resident identifier is required.");
  }

  signal.throwIfAborted();

  const { data } = await api.get<ResidentResponse>(
    `residents/${encodeURIComponent(residentId)}/`,
    { signal },
  );

  signal.throwIfAborted();

  if (
    !data ||
    data.id !== residentId ||
    typeof data.reference !== "string" ||
    typeof data.is_archived !== "boolean"
  ) {
    throw new Error("Invalid resident profile response.");
  }

  return toRow(data);
}

export async function loadResidents(signal: AbortSignal): Promise<RecordRow[]> {
  const rows: RecordRow[] = [];
  let page = 1;

  for (;;) {
    const { data } = await api.get<{
      results: ResidentResponse[];
      next: string | null;
    }>("residents/", { params: { page }, signal });

    rows.push(...data.results.map(toRow));

    if (!data.next) return rows;

    page++;
  }
}

export type ResidentDuplicateCandidate = {
  resident_id: string;
  reference: string;
  display_name: string;
  reasons: string[];
};

export type ResidentDuplicateResult = {
  candidates: ResidentDuplicateCandidate[];
  truncated: boolean;
};

export type ResidentDuplicateInput = {
  firstName: string;
  surname: string;
  birthdate: string;
};

function isDuplicateCandidate(
  value: unknown,
): value is ResidentDuplicateCandidate {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return false;

  const candidate = value as Record<string, unknown>;

  return (
    Object.keys(candidate).length === 4 &&
    typeof candidate.resident_id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      candidate.resident_id,
    ) &&
    typeof candidate.reference === "string" &&
    candidate.reference.trim().length > 0 &&
    typeof candidate.display_name === "string" &&
    candidate.display_name.trim().length > 0 &&
    Array.isArray(candidate.reasons) &&
    candidate.reasons.length > 0 &&
    candidate.reasons.every(
      (reason: unknown) =>
        typeof reason === "string" && reason.trim().length > 0,
    )
  );
}

function validateDuplicateResult(
  value: unknown,
): ResidentDuplicateResult {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid duplicate-check response.");

  const result = value as Record<string, unknown>;

  if (
    Object.keys(result).length !== 2 ||
    typeof result.truncated !== "boolean" ||
    !Array.isArray(result.candidates) ||
    result.candidates.length > 20 ||
    !result.candidates.every(isDuplicateCandidate)
  )
    throw new Error("Invalid duplicate-check response.");

  const candidates: ResidentDuplicateCandidate[] = result.candidates;

  if (
    new Set(candidates.map((candidate) => candidate.resident_id)).size !==
      candidates.length ||
    (result.truncated && candidates.length !== 20)
  )
    throw new Error("Invalid duplicate-check response.");

  return {
    candidates,
    truncated: result.truncated,
  };
}

/**
 * Advisory duplicate review for new database resident registration.
 * This operation never creates, merges, or modifies resident records.
 */
export async function checkResidentDuplicates(
  input: ResidentDuplicateInput,
  signal: AbortSignal,
): Promise<ResidentDuplicateResult> {
  const givenName = input.firstName.trim();
  const familyName = input.surname.trim();

  if (
    !givenName ||
    !familyName ||
    givenName.length > 150 ||
    familyName.length > 150 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.birthdate)
  )
    throw new Error("Complete the required resident identity fields.");

  signal.throwIfAborted();

  await api.get("auth/csrf/", { signal });

  signal.throwIfAborted();

  const response = await api.post<unknown>(
    "residents/duplicate-check/",
    {
      given_name: givenName,
      family_name: familyName,
      birth_date: input.birthdate,
    },
    { signal },
  );

  signal.throwIfAborted();

  if (response.status !== 200)
    throw new Error("Duplicate review could not be confirmed.");

  return validateDuplicateResult(response.data);
}

export async function persistResident(
  row: RecordRow,
  photo?: File,
): Promise<RecordRow> {
  await api.get("auth/csrf/");

  const payload: Record<string, unknown> = {};

  for (const [key, field] of Object.entries(residentFields)) {
    if (row[key] !== undefined)
      payload[field] = field === "birth_date" ? row[key] || null : row[key];
  }

  // IDs, verification, timestamps, archive status and custom extension
  // values are never overwritten by ordinary profile updates.
  let body: Record<string, unknown> | FormData = payload;

  if (photo) {
    const form = new FormData();

    for (const [key, value] of Object.entries(payload))
      form.append(key, value === null ? "" : String(value));

    form.append("photo", photo);
    body = form;
  }

  const response =
    row._storage === "database"
      ? await api.patch<ResidentResponse>(`residents/${row.id}/`, body)
      : await api.post<ResidentResponse>("residents/", body);

  return toRow(response.data);
}

async function changeResidentArchiveState(
  residentId: string,
  operation: "archive" | "restore",
): Promise<RecordRow> {
  await api.get("auth/csrf/");

  const { data } = await api.post<ResidentResponse>(
    `residents/${encodeURIComponent(residentId)}/${operation}/`,
    {},
  );

  return toRow(data);
}

export async function archiveResident(residentId: string): Promise<RecordRow> {
  return changeResidentArchiveState(residentId, "archive");
}

export async function restoreResident(residentId: string): Promise<RecordRow> {
  return changeResidentArchiveState(residentId, "restore");
}

export function residentError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const data = error.response?.data;

    if (status === 409) {
      if (
        data &&
        typeof data === "object" &&
        typeof data.detail === "string" &&
        data.detail.trim()
      ) {
        return data.detail;
      }

      return "The resident has unresolved relationships. Resolve current and scheduled household memberships or housing occupancies before archiving.";
    }

    if (status === 404)
      return "The resident record or API endpoint could not be found. Refresh the directory and check that the frontend and backend versions match.";

    if (status === 401)
      return "Your staff session expired. Sign in again, then retry the operation.";

    if (status === 403)
      return "Your account is not permitted to perform this resident operation. Contact an administrator.";

    if (status === 429)
      return formatRateLimitMessage(getRateLimitWaitSeconds(error), "registry");

    if (!error.response)
      return "The BIMS backend could not be reached or did not respond. Refresh the resident record to confirm its current state before retrying.";

    if (data && typeof data === "object") {
      return Object.entries(data)
        .map(
          ([field, message]) =>
            `${field}: ${Array.isArray(message) ? message.join(" ") : String(message)}`,
        )
        .join(" ");
    }
  }

  return "The resident operation could not be confirmed. Refresh the record and try again.";
}
