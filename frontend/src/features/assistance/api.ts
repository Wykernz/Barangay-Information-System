import axios from "axios";
import { api } from "../../api";
import {
  formatRateLimitMessage,
  getRateLimitWaitSeconds,
} from "../../rateLimit";

export type AssistanceProgram = {
  id: string;
  code: string;
  name: string;
  sponsoring_agency: string;
  description: string;
  is_active: boolean;
  created_at: string;
};

export type EnrollmentStatus =
  "PENDING_VERIFICATION" | "ACTIVE" | "SUSPENDED" | "EXITED" | "REJECTED";

export type ProgramEnrollment = {
  id: string;
  reference: string;
  program: string;
  program_code: string;
  program_name: string;
  household: string;
  household_reference: string;
  household_label: string;
  primary_resident: string | null;
  primary_resident_reference: string | null;
  external_beneficiary_id: string;
  status: EnrollmentStatus;
  effective_from: string;
  effective_to: string | null;
  verification_source: string;
  notes: string;
  created_by_username: string | null;
  created_at: string;
};

export type EnrollmentHistoryEntry = {
  id: string;
  previous_status: string;
  new_status: EnrollmentStatus;
  reason: string;
  created_by_username: string | null;
  created_at: string;
};

export type HouseholdOption = {
  id: string;
  reference: string;
  label: string;
  is_active: boolean;
};

export type Page<T> = {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
};

export function localTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export async function listAssistancePrograms(
  signal?: AbortSignal,
): Promise<Page<AssistanceProgram>> {
  return (
    await api.get<Page<AssistanceProgram>>("assistance-programs/", { signal })
  ).data;
}

export async function createAssistanceProgram(input: {
  code: string;
  name: string;
  sponsoring_agency: string;
  description: string;
}): Promise<AssistanceProgram> {
  await api.get("auth/csrf/");
  return (await api.post<AssistanceProgram>("assistance-programs/", input))
    .data;
}

export async function listHouseholds(
  signal?: AbortSignal,
): Promise<Page<HouseholdOption>> {
  return (await api.get<Page<HouseholdOption>>("households/", { signal })).data;
}

export async function listEnrollments(
  params: { status?: string } = {},
  signal?: AbortSignal,
): Promise<Page<ProgramEnrollment>> {
  return (
    await api.get<Page<ProgramEnrollment>>("assistance-enrollments/", {
      params,
      signal,
    })
  ).data;
}

export async function createEnrollment(input: {
  program: string;
  household: string;
  effective_from: string;
  external_beneficiary_id: string;
  verification_source: string;
  notes: string;
}): Promise<ProgramEnrollment> {
  await api.get("auth/csrf/");
  return (await api.post<ProgramEnrollment>("assistance-enrollments/", input))
    .data;
}

export async function transitionEnrollment(input: {
  id: string;
  new_status: EnrollmentStatus;
  reason: string;
}): Promise<ProgramEnrollment> {
  await api.get("auth/csrf/");
  return (
    await api.post<ProgramEnrollment>(
      `assistance-enrollments/${encodeURIComponent(input.id)}/transition/`,
      { new_status: input.new_status, reason: input.reason },
    )
  ).data;
}

export async function getEnrollmentHistory(
  id: string,
  signal?: AbortSignal,
): Promise<EnrollmentHistoryEntry[]> {
  return (
    await api.get<EnrollmentHistoryEntry[]>(
      `assistance-enrollments/${encodeURIComponent(id)}/history/`,
      { signal },
    )
  ).data;
}

export function assistanceError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    if (status === 401)
      return "Your session expired. Sign in again to manage assistance programs.";
    if (status === 403)
      return "Your account is not permitted to perform this assistance action.";
    if (status === 429)
      return formatRateLimitMessage(getRateLimitWaitSeconds(error), "registry");
    const data = error.response?.data as { detail?: string } | undefined;
    if (status === 409 && data?.detail) return data.detail;
    if (status === 400 && data?.detail) return data.detail;
    if (status === 400)
      return "Check the program, household, date, and reason fields.";
  }
  return "The social assistance service is unavailable. Please retry.";
}
