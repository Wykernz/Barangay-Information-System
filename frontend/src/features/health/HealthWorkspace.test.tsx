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
import { AxiosError } from "axios";
import { api } from "../../api";
import HealthWorkspace from "../../HealthWorkspace";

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

function renderHealthWorkspace() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <HealthWorkspace />
    </QueryClientProvider>,
  );
}

function axiosError(status: number, headers: Record<string, string> = {}) {
  return new AxiosError(
    "Synthetic error",
    "ERR_BAD_REQUEST",
    undefined,
    undefined,
    {
      status,
      data: {},
      statusText: "Synthetic",
      headers,
      config: { headers: {} } as never,
    },
  );
}

describe("HealthWorkspace", () => {
  test("shows explicit denial on 403 and hides subject search and capture form", async () => {
    vi.mocked(api.get).mockRejectedValueOnce(axiosError(403));

    renderHealthWorkspace();
    await screen.findByText(/has not been assigned health access/i);
    expect(screen.queryByLabelText(/Name or resident reference/i)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Record assessment" }),
    ).toBeNull();
  });

  test("shows Retry on service failure and recovers when retried", async () => {
    vi.mocked(api.get)
      .mockRejectedValueOnce(axiosError(503))
      .mockResolvedValueOnce({
        data: { health_only: true, capture_available: true },
      })
      .mockResolvedValueOnce({
        data: { count: 0, next: null, previous: null, results: [] },
      });

    renderHealthWorkspace();
    const retry = await screen.findByRole("button", { name: "Retry" });
    fireEvent.click(retry);
    await screen.findByText(/Your health-section access is confirmed\./);
  });

  test("searches minimized subject, records dated assessment via CSRF+POST, and refreshes history", async () => {
    const subject = {
      id: "00000000-0000-4000-8000-000000000101",
      reference: "RES-000101",
      given_name: "Maria",
      middle_name: "S.",
      family_name: "Reyes",
      suffix: "",
      birth_date: "1995-04-12",
      sex: "Female",
    };
    const savedAssessment = {
      id: "00000000-0000-4000-8000-000000000201",
      person: subject.id,
      person_reference: subject.reference,
      person_name: "Maria S. Reyes",
      assessment_date: "2027-01-02",
      pregnancy_notes: "Routine synthetic prenatal check.",
      family_planning_notes: "",
      tb_screening_notes: "",
      other_health_notes: "",
      created_at: "2027-01-02T08:00:00Z",
      created_by: 1,
      created_by_username: "health_center_admin",
    };

    let posted = false;
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url === "health/workspace/") {
        return { data: { health_only: true, capture_available: true } };
      }
      if (url === "health/subjects/") {
        return { data: { results: [subject], truncated: false } };
      }
      if (url === "auth/csrf/") {
        return { data: { csrfToken: "synthetic-csrf" } };
      }
      if (url === "health/assessments/") {
        return {
          data: {
            count: posted ? 1 : 0,
            next: null,
            previous: null,
            results: posted ? [savedAssessment] : [],
          },
        };
      }
      throw new Error(`Unexpected GET: ${url}`);
    });

    vi.mocked(api.post).mockImplementation(async () => {
      posted = true;
      return { data: savedAssessment };
    });

    renderHealthWorkspace();
    await screen.findByText(/Find resident/);

    fireEvent.change(screen.getByLabelText(/Name or resident reference/i), {
      target: { value: "Reyes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("Maria S. Reyes");

    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    fireEvent.change(screen.getByLabelText("Pregnancy notes"), {
      target: { value: "Routine synthetic prenatal check." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record assessment" }));

    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith("auth/csrf/");
      expect(api.post).toHaveBeenCalledWith(
        "health/assessments/",
        expect.objectContaining({
          person: subject.id,
          pregnancy_notes: "Routine synthetic prenatal check.",
        }),
      );
    });
    await screen.findByText(/Health assessment recorded\./);
    await screen.findByText(/Recorded by health_center_admin/);
  });

  test("429 on assessment save preserves typed notes and displays Retry-After wait", async () => {
    const subject = {
      id: "00000000-0000-4000-8000-000000000102",
      reference: "RES-000102",
      given_name: "Jose",
      middle_name: "",
      family_name: "Santos",
      suffix: "",
      birth_date: "1990-01-01",
      sex: "Male",
    };

    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url === "health/workspace/") {
        return { data: { health_only: true, capture_available: true } };
      }
      if (url === "health/subjects/") {
        return { data: { results: [subject], truncated: false } };
      }
      if (url === "auth/csrf/") {
        return { data: { csrfToken: "synthetic-csrf" } };
      }
      if (url === "health/assessments/") {
        return { data: { count: 0, next: null, previous: null, results: [] } };
      }
      throw new Error(`Unexpected GET: ${url}`);
    });
    vi.mocked(api.post).mockRejectedValueOnce(
      axiosError(429, { "retry-after": "25" }),
    );

    renderHealthWorkspace();
    await screen.findByText(/Find resident/);
    fireEvent.change(screen.getByLabelText(/Name or resident reference/i), {
      target: { value: "Santos" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("Jose Santos");
    fireEvent.click(screen.getByRole("button", { name: "Select" }));

    const tbInput = screen.getByLabelText(
      "TB screening notes",
    ) as HTMLTextAreaElement;
    fireEvent.change(tbInput, { target: { value: "Draft note preserved" } });
    fireEvent.click(screen.getByRole("button", { name: "Record assessment" }));

    await screen.findByText(/Wait 25 seconds before trying again\./);
    expect(tbInput.value).toBe("Draft note preserved");
  });
});
