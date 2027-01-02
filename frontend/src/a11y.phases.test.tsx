// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { api } from "./api";
import Reports from "./pages/Reports";
import HealthWorkspace from "./HealthWorkspace";
import AppointmentsPage from "./features/appointments/AppointmentsPage";
import CasesPage from "./features/cases/CasesPage";
import MigrationPage from "./features/migration/MigrationPage";
import SurveysPage from "./features/surveys/SurveysPage";
import SocialAssistancePage from "./features/assistance/SocialAssistancePage";

vi.mock("./api", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function assertBaselineA11y(container: HTMLElement) {
  expect(container.querySelector("h1")).not.toBeNull();

  const buttons = Array.from(container.querySelectorAll("button"));
  for (const button of buttons) {
    const type = button.getAttribute("type");
    expect(type === "button" || type === "submit").toBe(true);
    const label = (
      button.getAttribute("aria-label") ||
      button.textContent ||
      ""
    ).trim();
    expect(label.length).toBeGreaterThan(0);
  }

  const controls = Array.from(
    container.querySelectorAll("input, select, textarea"),
  );
  for (const control of controls) {
    const id = control.getAttribute("id");
    const hasAriaLabel =
      Boolean(control.getAttribute("aria-label")?.trim()) ||
      Boolean(control.getAttribute("aria-labelledby")?.trim());
    const hasExplicitLabel =
      Boolean(id) && Boolean(container.querySelector(`label[for="${id}"]`));
    const hasWrappingLabel = Boolean(control.closest("label"));
    expect(hasAriaLabel || hasExplicitLabel || hasWrappingLabel).toBe(true);
  }
}

function wrap(node: React.ReactElement) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Phases B-F WCAG 2.2 AA automated baseline", () => {
  test("Reports page meets baseline heading, button, and control checks", async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        as_of: "2027-01-02",
        registered_persons: 1,
        verified_residents: 1,
        active_households: 1,
        registered_families: 1,
        housing_units: 1,
        occupied_units: 1,
        mapped_units: 0,
        appointments_summary: null,
        cases_summary: null,
      },
    });
    const { container } = wrap(<Reports />);
    await screen.findByText("Operational summary");
    assertBaselineA11y(container);
  });

  test("HealthWorkspace meets baseline heading, button, and label checks", async () => {
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url === "health/workspace/") {
        return { data: { health_only: true, capture_available: true } };
      }
      return { data: { count: 0, next: null, previous: null, results: [] } };
    });
    const { container } = wrap(<HealthWorkspace />);
    await screen.findByText("Find resident");
    assertBaselineA11y(container);
  });

  test("AppointmentsPage meets baseline heading, button, and label checks", async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: { count: 0, next: null, previous: null, results: [] },
    });
    const { container } = wrap(<AppointmentsPage />);
    await screen.findByRole("heading", { level: 1 });
    assertBaselineA11y(container);
  });

  test("CasesPage meets baseline heading, button, and label checks", async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: { count: 0, next: null, previous: null, results: [] },
    });
    const { container } = wrap(<CasesPage />);
    await screen.findByRole("heading", { level: 1 });
    assertBaselineA11y(container);
  });

  test("MigrationPage meets baseline heading, button, and label checks", async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: { count: 0, next: null, previous: null, results: [] },
    });
    const { container } = wrap(<MigrationPage />);
    await screen.findByRole("heading", { level: 1 });
    assertBaselineA11y(container);
  });

  test("SurveysPage meets baseline heading, button, and label checks", async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: { count: 0, next: null, previous: null, results: [] },
    });
    const { container } = wrap(<SurveysPage />);
    await screen.findByRole("heading", { level: 1 });
    assertBaselineA11y(container);
  });

  test("SocialAssistancePage meets baseline heading, button, and label checks", async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: { count: 0, next: null, previous: null, results: [] },
    });
    const { container } = wrap(<SocialAssistancePage />);
    await screen.findByRole("heading", { level: 1 });
    assertBaselineA11y(container);
  });
});
