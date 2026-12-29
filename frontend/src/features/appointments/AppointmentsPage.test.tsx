// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../api";
import AppointmentsPage from "./AppointmentsPage";

vi.mock("../../api", () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
}));

beforeEach(() => {
  vi.resetAllMocks();
});
afterEach(cleanup);

test("renders empty state when no services or appointments exist", async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: { count: 0, next: null, previous: null, results: [] },
  });
  render(<AppointmentsPage />);
  await screen.findByText("No appointments recorded");
  expect(
    (
      screen.getByRole("button", {
        name: /schedule appointment/i,
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
});

test("lists appointments, approves a scheduled item, and opens its status history", async () => {
  const service = {
    id: "svc-1",
    name: "Synthetic Service",
    description: "",
    duration_minutes: 30,
    capacity_per_slot: 1,
    is_active: true,
    created_at: "2026-12-29T01:00:00Z",
    updated_at: "2026-12-29T01:00:00Z",
  };
  const appointment = {
    id: "apt-1",
    reference: "APT-12345ABCDE",
    service: "svc-1",
    service_name: "Synthetic Service",
    resident: null,
    resident_reference: null,
    visitor_name: "Synthetic Visitor",
    purpose: "",
    scheduled_start: "2026-12-30T01:00:00Z",
    scheduled_end: "2026-12-30T02:00:00Z",
    status: "SCHEDULED",
    created_at: "2026-12-29T01:00:00Z",
    updated_at: "2026-12-29T01:00:00Z",
  };
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === "appointment-services/")
      return { data: { results: [service] } };
    if (url === "appointments/") return { data: { results: [appointment] } };
    if (url === "appointments/apt-1/history/") {
      return {
        data: [
          {
            id: "hist-1",
            appointment: "apt-1",
            previous_status: "",
            new_status: "SCHEDULED",
            reason: "Initial appointment scheduled.",
            actor: "u-1",
            actor_username: "staff_admin",
            previous_start: null,
            previous_end: null,
            new_start: appointment.scheduled_start,
            new_end: appointment.scheduled_end,
            created_at: "2026-12-29T01:00:00Z",
          },
        ],
      };
    }
    return { data: { results: [] } };
  });
  vi.mocked(api.post).mockResolvedValue({
    data: { ...appointment, status: "APPROVED" },
  });

  render(<AppointmentsPage />);
  await screen.findByText("APT-12345ABCDE");
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      "appointments/apt-1/approve/",
      { reason: "" },
      { signal: undefined },
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  await screen.findByText("History for APT-12345ABCDE");
  expect(screen.getByText(/Initial appointment scheduled/)).toBeTruthy();
});
