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
import SurveysPage from "./SurveysPage";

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

describe("SurveysPage", () => {
  test("records a dated utility observation and verifies it via CSRF+POST", async () => {
    const household = {
      id: "00000000-0000-4000-8000-000000000601",
      reference: "HH-601",
      label: "Synthetic Household",
      is_active: true,
    };
    const obs = {
      id: "00000000-0000-4000-8000-000000000701",
      reference: "SRV-701",
      household: household.id,
      household_reference: household.reference,
      household_label: household.label,
      housing_unit: null,
      housing_unit_reference: null,
      form_definition: null,
      form_definition_name: null,
      observed_on: "2027-01-02",
      source_method: "FIELD_VISIT",
      water_source: "LEVEL_III",
      sanitation_type: "",
      electricity_access: "GRID",
      waste_management: "",
      responses: {},
      notes: "",
      verification_status: "UNVERIFIED",
      verified_by: null,
      verified_by_username: null,
      verified_at: null,
      verification_note: "",
      created_by: 1,
      created_by_username: "admin",
      created_at: "2027-01-02T08:00:00Z",
    };

    let created = false;
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url === "auth/csrf/") return { data: { csrfToken: "synthetic" } };
      if (url === "households/") {
        return {
          data: { count: 1, next: null, previous: null, results: [household] },
        };
      }
      if (url === "survey-observations/") {
        return {
          data: {
            count: created ? 1 : 0,
            next: null,
            previous: null,
            results: created ? [obs] : [],
          },
        };
      }
      throw new Error(`Unexpected GET: ${url}`);
    });
    vi.mocked(api.post).mockImplementation(async (url) => {
      if (url === "survey-observations/") {
        created = true;
        return { data: obs };
      }
      return { data: { ...obs, verification_status: "VERIFIED" } };
    });

    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <SurveysPage />
      </QueryClientProvider>,
    );

    await screen.findByText(/HH-601/);
    fireEvent.change(screen.getByLabelText("Household"), {
      target: { value: household.id },
    });
    fireEvent.change(screen.getByLabelText("Water source"), {
      target: { value: "LEVEL_III" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record observation" }));

    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith("auth/csrf/");
      expect(api.post).toHaveBeenCalledWith(
        "survey-observations/",
        expect.objectContaining({
          household: household.id,
          water_source: "LEVEL_III",
        }),
      );
    });
    await screen.findByText(/SRV-701 · Synthetic Household/);
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(
        `survey-observations/${obs.id}/verify/`,
        { verification_status: "VERIFIED", note: "" },
      );
    });
  });
});
