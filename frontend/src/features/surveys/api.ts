import axios from "axios";
import { api } from "../../api";
import {
  formatRateLimitMessage,
  getRateLimitWaitSeconds,
} from "../../rateLimit";

export type HouseholdOption = {
  id: string;
  reference: string;
  label: string;
  is_active: boolean;
};

export type SurveyObservation = {
  id: string;
  reference: string;
  household: string;
  household_reference: string;
  household_label: string;
  housing_unit: string | null;
  housing_unit_reference: string | null;
  form_definition: string | null;
  form_definition_name: string | null;
  observed_on: string;
  source_method: string;
  water_source: string;
  sanitation_type: string;
  electricity_access: string;
  waste_management: string;
  responses: Record<string, unknown>;
  notes: string;
  verification_status: "UNVERIFIED" | "VERIFIED" | "NEEDS_REVIEW";
  verified_by: number | null;
  verified_by_username: string | null;
  verified_at: string | null;
  verification_note: string;
  created_by: number | null;
  created_by_username: string | null;
  created_at: string;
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

export async function listHouseholds(
  signal?: AbortSignal,
): Promise<Page<HouseholdOption>> {
  return (await api.get<Page<HouseholdOption>>("households/", { signal })).data;
}

export async function listSurveyObservations(
  params: { verification_status?: string } = {},
  signal?: AbortSignal,
): Promise<Page<SurveyObservation>> {
  return (
    await api.get<Page<SurveyObservation>>("survey-observations/", {
      params,
      signal,
    })
  ).data;
}

export async function createSurveyObservation(input: {
  household: string;
  observed_on: string;
  source_method: string;
  water_source: string;
  sanitation_type: string;
  electricity_access: string;
  waste_management: string;
  notes: string;
}): Promise<SurveyObservation> {
  await api.get("auth/csrf/");
  return (await api.post<SurveyObservation>("survey-observations/", input))
    .data;
}

export async function verifySurveyObservation(input: {
  id: string;
  verification_status: "VERIFIED" | "NEEDS_REVIEW";
  note?: string;
}): Promise<SurveyObservation> {
  await api.get("auth/csrf/");
  return (
    await api.post<SurveyObservation>(
      `survey-observations/${encodeURIComponent(input.id)}/verify/`,
      {
        verification_status: input.verification_status,
        note: input.note ?? "",
      },
    )
  ).data;
}

export function surveyError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    if (status === 401)
      return "Your session expired. Sign in again to manage survey observations.";
    if (status === 403)
      return "Your account is not permitted to perform this survey action.";
    if (status === 429)
      return formatRateLimitMessage(getRateLimitWaitSeconds(error), "registry");
    const data = error.response?.data as { detail?: string } | undefined;
    if (status === 400 && data?.detail) return data.detail;
    if (status === 400)
      return "Check the household, observation date, and utility fields.";
  }
  return "The survey service is unavailable. Please retry.";
}
