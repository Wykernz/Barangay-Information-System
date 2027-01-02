// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api } from "../../api";
import SocialAssistancePage from "./SocialAssistancePage";

vi.mock("../../api", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("SocialAssistancePage", () => {
  test("creates a program, enrolls a household, and activates enrollment via CSRF+POST", async () => {
    const program = {
      id: "00000000-0000-4000-8000-000000000801",
      code: "SYNTH-01",
      name: "Synthetic Support",
      sponsoring_agency: "Synthetic Office",
      description: "",
      is_active: true,
      created_at: "2027-01-02T08:00:00Z",
    };
    const household = {
      id: "00000000-0000-4000-8000-000000000802",
      reference: "HH-802",
      label: "Synthetic HH",
      is_active: true,
    };
    const enrollment = {
      id: "00000000-0000-4000-8000-000000000803",
      reference: "AST-803",
      program: program.id,
      program_code: program.code,
      program_name: program.name,
      household: household.id,
      household_reference: household.reference,
      household_label: household.label,
      primary_resident: null,
      primary_resident_reference: null,
      external_beneficiary_id: "",
      status: "PENDING_VERIFICATION",
      effective_from: "2027-01-02",
      effective_to: null,
      verification_source: "",
      notes: "",
      created_by_username: "admin",
      created_at: "2027-01-02T08:00:00Z",
    };

    let enrolled = false;
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url === "auth/csrf/") return { data: { csrfToken: "synthetic" } };
      if (url === "assistance-programs/") {
        return {
          data: { count: 1, next: null, previous: null, results: [program] },
        };
      }
      if (url === "households/") {
        return {
          data: { count: 1, next: null, previous: null, results: [household] },
        };
      }
      if (url === "assistance-enrollments/") {
        return {
          data: {
            count: enrolled ? 1 : 0,
            next: null,
            previous: null,
            results: enrolled ? [enrollment] : [],
          },
        };
      }
      throw new Error(`Unexpected GET: ${url}`);
    });
    vi.mocked(api.post).mockImplementation(async (url) => {
      if (url === "assistance-enrollments/") {
        enrolled = true;
        return { data: enrollment };
      }
      return { data: { ...enrollment, status: "ACTIVE" } };
    });

    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <SocialAssistancePage />
      </QueryClientProvider>,
    );

    await screen.findByText(/SYNTH-01 — Synthetic Support/);
    fireEvent.change(screen.getByLabelText("Program"), {
      target: { value: program.id },
    });
    fireEvent.change(screen.getByLabelText("Household"), {
      target: { value: household.id },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enroll household" }));

    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith("auth/csrf/");
      expect(api.post).toHaveBeenCalledWith(
        "assistance-enrollments/",
        expect.objectContaining({
          program: program.id,
          household: household.id,
        }),
      );
    });
    await screen.findByText(/AST-803 · SYNTH-01 — Synthetic HH/);
    fireEvent.click(screen.getByRole("button", { name: "Activate" }));
    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(
        `assistance-enrollments/${enrollment.id}/transition/`,
        { new_status: "ACTIVE", reason: "" },
      );
    });
  });
});
