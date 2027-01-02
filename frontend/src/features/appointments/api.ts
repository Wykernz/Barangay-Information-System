import axios from "axios";
import { api } from "../../api";
import {
  formatRateLimitMessage,
  getRateLimitWaitSeconds,
} from "../../rateLimit";

export type AppointmentStatus =
  "SCHEDULED" | "APPROVED" | "REJECTED" | "CANCELLED" | "COMPLETED" | "NO_SHOW";

export type AppointmentService = {
  id: string;
  name: string;
  description: string;
  duration_minutes: number;
  capacity_per_slot: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type ServiceOperatingHour = {
  id: string;
  service: string;
  day_of_week: number;
  opens_at: string;
  closes_at: string;
  is_active: boolean;
};

export type ServiceClosure = {
  id: string;
  service: string | null;
  closed_on: string;
  reason: string;
  is_active: boolean;
};

export type Appointment = {
  id: string;
  reference: string;
  service: string;
  service_name: string;
  resident: string | null;
  resident_reference: string | null;
  visitor_name: string;
  purpose: string;
  scheduled_start: string;
  scheduled_end: string;
  status: AppointmentStatus;
  created_at: string;
  updated_at: string;
};

export type AppointmentHistoryEntry = {
  id: string;
  appointment: string;
  previous_status: string;
  new_status: AppointmentStatus;
  reason: string;
  actor: string | null;
  actor_username: string | null;
  previous_start: string | null;
  previous_end: string | null;
  new_start: string | null;
  new_end: string | null;
  created_at: string;
};

type Page<T> = {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
};

export const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatus, string> = {
  SCHEDULED: "Scheduled",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
  COMPLETED: "Completed",
  NO_SHOW: "No-show",
};

export const WEEKDAY_LABELS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export function appointmentError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const detail = (error.response?.data as { detail?: string } | undefined)
      ?.detail;
    if (status === 401)
      return "Your session expired. Sign in again before managing appointments.";
    if (status === 403)
      return "Your account is not permitted to perform this appointment action.";
    if (status === 429)
      return formatRateLimitMessage(getRateLimitWaitSeconds(error), "registry");
    if (status === 409 && detail) return detail;
    if (status === 400)
      return detail || "Check the appointment details and try again.";
  }
  return "The appointment service could not be reached. No change was confirmed.";
}

export async function loadAppointmentServices(
  signal?: AbortSignal,
): Promise<AppointmentService[]> {
  const { data } = await api.get<Page<AppointmentService>>(
    "appointment-services/",
    { signal },
  );
  return data.results;
}

export async function loadOperatingHours(
  signal?: AbortSignal,
): Promise<ServiceOperatingHour[]> {
  const { data } = await api.get<Page<ServiceOperatingHour>>(
    "appointment-hours/",
    { signal },
  );
  return data.results;
}

export async function loadClosures(
  signal?: AbortSignal,
): Promise<ServiceClosure[]> {
  const { data } = await api.get<Page<ServiceClosure>>(
    "appointment-closures/",
    { signal },
  );
  return data.results;
}

export async function loadAppointments(
  params: { search?: string; status?: string; service?: string },
  signal?: AbortSignal,
): Promise<Appointment[]> {
  const { data } = await api.get<Page<Appointment>>("appointments/", {
    params,
    signal,
  });
  return data.results;
}

export async function createAppointmentService(
  input: {
    name: string;
    description: string;
    duration_minutes: number;
    capacity_per_slot: number;
  },
  signal?: AbortSignal,
): Promise<AppointmentService> {
  await api.get("auth/csrf/", { signal });
  signal?.throwIfAborted();
  const { data } = await api.post<AppointmentService>(
    "appointment-services/",
    input,
    { signal },
  );
  return data;
}

export async function createOperatingHour(
  input: {
    service: string;
    day_of_week: number;
    opens_at: string;
    closes_at: string;
  },
  signal?: AbortSignal,
): Promise<ServiceOperatingHour> {
  await api.get("auth/csrf/", { signal });
  signal?.throwIfAborted();
  const { data } = await api.post<ServiceOperatingHour>(
    "appointment-hours/",
    input,
    { signal },
  );
  return data;
}

export async function createClosure(
  input: { service: string | null; closed_on: string; reason: string },
  signal?: AbortSignal,
): Promise<ServiceClosure> {
  await api.get("auth/csrf/", { signal });
  signal?.throwIfAborted();
  const { data } = await api.post<ServiceClosure>(
    "appointment-closures/",
    input,
    { signal },
  );
  return data;
}

export async function scheduleAppointment(
  input: {
    service: string;
    resident?: string | null;
    visitor_name?: string;
    purpose?: string;
    scheduled_start: string;
    scheduled_end: string;
  },
  signal?: AbortSignal,
): Promise<Appointment> {
  await api.get("auth/csrf/", { signal });
  signal?.throwIfAborted();
  const { data } = await api.post<Appointment>("appointments/", input, {
    signal,
  });
  return data;
}

export async function transitionAppointment(
  id: string,
  action: "approve" | "reject" | "cancel" | "complete" | "no-show",
  reason = "",
  signal?: AbortSignal,
): Promise<Appointment> {
  await api.get("auth/csrf/", { signal });
  signal?.throwIfAborted();
  const { data } = await api.post<Appointment>(
    `appointments/${encodeURIComponent(id)}/${action}/`,
    { reason },
    { signal },
  );
  return data;
}

export async function rescheduleAppointment(
  id: string,
  input: { scheduled_start: string; scheduled_end: string; reason?: string },
  signal?: AbortSignal,
): Promise<Appointment> {
  await api.get("auth/csrf/", { signal });
  signal?.throwIfAborted();
  const { data } = await api.post<Appointment>(
    `appointments/${encodeURIComponent(id)}/reschedule/`,
    input,
    { signal },
  );
  return data;
}

export async function loadAppointmentHistory(
  id: string,
  signal?: AbortSignal,
): Promise<AppointmentHistoryEntry[]> {
  const { data } = await api.get<AppointmentHistoryEntry[]>(
    `appointments/${encodeURIComponent(id)}/history/`,
    { signal },
  );
  return data;
}
