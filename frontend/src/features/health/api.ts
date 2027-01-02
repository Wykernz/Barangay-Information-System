import axios from "axios";
import { api } from "../../api";
import {
  formatRateLimitMessage,
  getRateLimitWaitSeconds,
} from "../../rateLimit";

export type HealthWorkspaceStatus = {
  health_only: boolean;
  capture_available: boolean;
};

export type HealthSubject = {
  id: string;
  reference: string;
  given_name: string;
  middle_name: string;
  family_name: string;
  suffix: string;
  birth_date: string | null;
  sex: string;
};

export type HealthSubjectSearchResult = {
  results: HealthSubject[];
  truncated: boolean;
};

export type HealthAssessment = {
  id: string;
  person: string;
  person_reference: string;
  person_name: string;
  assessment_date: string;
  pregnancy_notes: string;
  family_planning_notes: string;
  tb_screening_notes: string;
  other_health_notes: string;
  created_at: string;
  created_by: number | null;
  created_by_username: string | null;
};

export type CreateHealthAssessmentInput = {
  person: string;
  assessment_date: string;
  pregnancy_notes: string;
  family_planning_notes: string;
  tb_screening_notes: string;
  other_health_notes: string;
};

export type Page<T> = {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
};

export async function getHealthWorkspace(
  signal?: AbortSignal,
): Promise<HealthWorkspaceStatus> {
  return (await api.get<HealthWorkspaceStatus>("health/workspace/", { signal }))
    .data;
}

export async function searchHealthSubjects(
  query: string,
  signal?: AbortSignal,
): Promise<HealthSubjectSearchResult> {
  return (
    await api.get<HealthSubjectSearchResult>("health/subjects/", {
      params: { q: query },
      signal,
    })
  ).data;
}

export async function listHealthAssessments(
  params: { person?: string; assessment_date?: string; page?: number } = {},
  signal?: AbortSignal,
): Promise<Page<HealthAssessment>> {
  return (
    await api.get<Page<HealthAssessment>>("health/assessments/", {
      params,
      signal,
    })
  ).data;
}

export async function createHealthAssessment(
  input: CreateHealthAssessmentInput,
): Promise<HealthAssessment> {
  await api.get("auth/csrf/");
  return (await api.post<HealthAssessment>("health/assessments/", input)).data;
}

export function formatSubjectName(subject: HealthSubject): string {
  return [
    subject.given_name,
    subject.middle_name,
    subject.family_name,
    subject.suffix,
  ]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");
}

export function localTodayIso(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function calculateAgeYears(birthDate: string | null): string {
  if (!birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
    return "Not recorded";
  }
  const [yearText, monthText, dayText] = birthDate.split("-");
  const birthYear = Number.parseInt(yearText, 10);
  const birthMonth = Number.parseInt(monthText, 10);
  const birthDay = Number.parseInt(dayText, 10);
  const today = new Date();
  let age = today.getFullYear() - birthYear;
  const currentMonth = today.getMonth() + 1;
  const currentDay = today.getDate();
  if (
    currentMonth < birthMonth ||
    (currentMonth === birthMonth && currentDay < birthDay)
  ) {
    age -= 1;
  }
  if (age < 0 || !Number.isFinite(age)) return "Not recorded";
  return `${age}`;
}

export function healthError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    if (status === 401) {
      return "Your session expired. Sign in again to access health records.";
    }
    if (status === 403) {
      return "This account has not been assigned health access. Contact your administrator.";
    }
    if (status === 429) {
      return formatRateLimitMessage(getRateLimitWaitSeconds(error), "registry");
    }
    const data = error.response?.data;
    if (status === 400 && data && typeof data === "object") {
      if ("detail" in data && typeof data.detail === "string") {
        return data.detail;
      }
      const messages = Object.entries(data as Record<string, unknown>)
        .flatMap(([field, value]) => {
          if (Array.isArray(value)) {
            return value
              .filter((item): item is string => typeof item === "string")
              .map((item) => `${field}: ${item}`);
          }
          return typeof value === "string" ? [`${field}: ${value}`] : [];
        })
        .slice(0, 3);
      if (messages.length) return messages.join(" ");
    }
  }
  return "The health service is unavailable. Please retry.";
}
