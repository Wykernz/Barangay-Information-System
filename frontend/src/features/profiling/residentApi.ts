import axios from "axios";
import { api } from "../../api";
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
