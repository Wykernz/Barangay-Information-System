import axios from "axios";
import { api } from "../../api";
import {
  formatRateLimitMessage,
  getRateLimitWaitSeconds,
} from "../../rateLimit";

export type CaseStatus =
  | "REGISTERED"
  | "ASSIGNED"
  | "IN_REVIEW"
  | "RESOLVED"
  | "WITHDRAWN"
  | "REFERRED"
  | "CLOSED";

export type CaseCategory = {
  id: string;
  name: string;
  description: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type ComplaintCase = {
  id: string;
  reference: string;
  category: string;
  category_name: string;
  title: string;
  incident_date: string | null;
  incident_location: string;
  summary: string;
  complainant_resident: string | null;
  complainant_name: string;
  respondent_resident: string | null;
  respondent_name: string;
  assigned_officer: string | null;
  assigned_officer_username: string | null;
  status: CaseStatus;
  disposition_note: string;
  created_at: string;
  updated_at: string;
};

export type CaseActivity = {
  id: string;
  case: string;
  activity_type: string;
  previous_status: string;
  new_status: string;
  note: string;
  actor: string | null;
  actor_username: string | null;
  created_at: string;
};

export type CaseAttachment = {
  id: string;
  case: string;
  original_filename: string;
  content_type: string;
  size_bytes: number;
  description: string;
  created_at: string;
};

type Page<T> = {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
};

export const CASE_STATUS_LABELS: Record<CaseStatus, string> = {
  REGISTERED: "Registered",
  ASSIGNED: "Assigned",
  IN_REVIEW: "In review",
  RESOLVED: "Resolved",
  WITHDRAWN: "Withdrawn",
  REFERRED: "Referred",
  CLOSED: "Closed",
};

export function caseError(error: unknown): {
  forbidden: boolean;
  message: string;
} {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const detail = (error.response?.data as { detail?: string } | undefined)
      ?.detail;
    if (status === 401)
      return {
        forbidden: false,
        message: "Your session expired. Sign in again to access cases.",
      };
    if (status === 403)
      return {
        forbidden: true,
        message:
          detail ||
          "Explicit Case Officers or Case Administrators access is required. Case records are omitted for accounts without explicit case access.",
      };
    if (status === 409 && detail) return { forbidden: false, message: detail };
    if (status === 429)
      return {
        forbidden: false,
        message: formatRateLimitMessage(
          getRateLimitWaitSeconds(error),
          "registry",
        ),
      };
    if (status === 400)
      return {
        forbidden: false,
        message: detail || "Check the case details and try again.",
      };
  }
  return {
    forbidden: false,
    message: "The cases service could not be reached. No change was confirmed.",
  };
}

export async function loadCaseCategories(
  signal?: AbortSignal,
): Promise<CaseCategory[]> {
  const { data } = await api.get<Page<CaseCategory>>("case-categories/", {
    signal,
  });
  return data.results;
}

export async function createCaseCategory(
  input: { name: string; description: string },
  signal?: AbortSignal,
): Promise<CaseCategory> {
  await api.get("auth/csrf/", { signal });
  signal?.throwIfAborted();
  const { data } = await api.post<CaseCategory>("case-categories/", input, {
    signal,
  });
  return data;
}

export async function loadCases(
  params: { search?: string; status?: string; category?: string },
  signal?: AbortSignal,
): Promise<ComplaintCase[]> {
  const { data } = await api.get<Page<ComplaintCase>>("cases/", {
    params,
    signal,
  });
  return data.results;
}

export async function registerCase(
  input: {
    category: string;
    title: string;
    incident_date?: string | null;
    incident_location?: string;
    summary: string;
    complainant_name: string;
    respondent_name?: string;
  },
  signal?: AbortSignal,
): Promise<ComplaintCase> {
  await api.get("auth/csrf/", { signal });
  signal?.throwIfAborted();
  const { data } = await api.post<ComplaintCase>("cases/", input, { signal });
  return data;
}

export async function transitionCase(
  id: string,
  action: "review" | "resolve" | "withdraw" | "refer" | "close",
  note = "",
  signal?: AbortSignal,
): Promise<ComplaintCase> {
  await api.get("auth/csrf/", { signal });
  signal?.throwIfAborted();
  const { data } = await api.post<ComplaintCase>(
    `cases/${encodeURIComponent(id)}/${action}/`,
    { note },
    { signal },
  );
  return data;
}

export async function loadCaseActivities(
  id: string,
  signal?: AbortSignal,
): Promise<CaseActivity[]> {
  const { data } = await api.get<CaseActivity[]>(
    `cases/${encodeURIComponent(id)}/activities/`,
    { signal },
  );
  return data;
}

export async function addCaseActivityNote(
  id: string,
  note: string,
  signal?: AbortSignal,
): Promise<CaseActivity> {
  await api.get("auth/csrf/", { signal });
  signal?.throwIfAborted();
  const { data } = await api.post<CaseActivity>(
    `cases/${encodeURIComponent(id)}/activities/`,
    { note },
    { signal },
  );
  return data;
}

export async function loadCaseAttachments(
  id: string,
  signal?: AbortSignal,
): Promise<CaseAttachment[]> {
  const { data } = await api.get<CaseAttachment[]>(
    `cases/${encodeURIComponent(id)}/attachments/`,
    { signal },
  );
  return data;
}

export async function uploadCaseAttachment(
  id: string,
  file: File,
  description: string,
  signal?: AbortSignal,
): Promise<CaseAttachment> {
  await api.get("auth/csrf/", { signal });
  signal?.throwIfAborted();
  const form = new FormData();
  form.append("file", file);
  form.append("description", description);
  const { data } = await api.post<CaseAttachment>(
    `cases/${encodeURIComponent(id)}/attachments/`,
    form,
    { signal },
  );
  return data;
}

export function caseAttachmentDownloadUrl(
  caseId: string,
  attachmentId: string,
): string {
  return `/api/v1/cases/${encodeURIComponent(caseId)}/attachments/${encodeURIComponent(attachmentId)}/download/`;
}
