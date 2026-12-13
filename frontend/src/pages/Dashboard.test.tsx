// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import Dashboard from "./Dashboard";
import { api } from "../api";

vi.mock("../api", () => ({ api: { get: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const overview = {
  as_of: "2026-11-22",
  registered_persons: 12,
  verified_residents: 7,
  active_households: 4,
  registered_families: 6,
  housing_units: 5,
  occupied_units: 3,
  mapped_units: null,
  age_groups: {
    "Early Childhood (0-5)": 2,
    "Senior Citizens (60-74)": 1,
    "75+ (classification pending)": 0,
  },
  household_sizes: {
    "0": 1,
    "1": 1,
    "2-3": 2,
    "4-5": 0,
    "6+": 0,
  },
  water_sources: {
    "Level I": 1,
    "Level III": 2,
    "Not recorded": 1,
  },
  sanitation: {
    "Flush-type toilet with septic tank": 2,
    None: 0,
    "Not recorded": 2,
  },
  data_quality: {
    "Residents missing birthdate": 1,
    "Residents awaiting verification": 5,
    "Residents missing residency classification": 2,
    "Households missing water source": 1,
    "Households missing sanitation": 2,
    "Housing units without current occupancy": 2,
  },
  residency: {
    Resident: 8,
    "Non-resident": 2,
    "Pending classification": 2,
  },
  sex: {
    Male: 5,
    Female: 6,
    "Other or not recorded": 1,
  },
};

function renderDashboard() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: {
            queries: { retry: false },
          },
        })
      }
    >
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockOverview(data: object = overview, events: object[] = []) {
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === "audit/events/") {
      return { data: { results: events } } as never;
    }

    return { data } as never;
  });
}

function openSection(name: string) {
  const button = screen.getByRole("button", { name });
  fireEvent.click(button);

  expect(button.getAttribute("aria-pressed")).toBe("true");
}

test("overview uses database aggregates and labels unsupported statistics", async () => {
  mockOverview();
  renderDashboard();

  const statistics = await screen.findByRole("region", {
    name: "Primary statistics",
  });

  expect(
    within(statistics).getByText("12").closest("a")?.getAttribute("href"),
  ).toBe("/residents");

  expect(
    within(statistics).getByText("7").closest("a")?.getAttribute("href"),
  ).toBe("/residents");

  const families = within(statistics).getByRole("link", {
    name: /Registered families/,
  });

  expect(families.getAttribute("href")).toBe("/families");
  expect(within(families).getByText("6")).toBeTruthy();

  expect(
    screen.getByText(
      /4Ps totals will appear when verified beneficiary records/,
    ),
  ).toBeTruthy();

  expect(
    within(statistics).getByText("Location count unavailable"),
  ).toBeTruthy();

  const locations = within(statistics).getByRole("link", {
    name: /Units with recorded locations/,
  });

  expect(locations.getAttribute("href")).toBe("/gis/properties");
  expect(within(locations).getByText("—")).toBeTruthy();

  expect(
    screen
      .getByRole("link", {
        name: /View housing map/,
      })
      .getAttribute("href"),
  ).toBe("/gis/properties");

  expect(
    screen
      .getByRole("link", {
        name: "Property map",
      })
      .getAttribute("href"),
  ).toBe("/gis/properties");

  expect(api.get).toHaveBeenCalledWith("overview/");
});

test("dashboard navigation organizes analytics and retains primary statistics", async () => {
  mockOverview();
  renderDashboard();

  await screen.findByRole("region", {
    name: "Primary statistics",
  });

  expect(
    screen
      .getByRole("button", { name: "Summary" })
      .getAttribute("aria-pressed"),
  ).toBe("true");

  expect(screen.getByRole("heading", { name: "Quick actions" })).toBeTruthy();

  openSection("Demographics");

  expect(
    screen.getByRole("region", {
      name: "Population by age group",
    }),
  ).toBeTruthy();

  expect(
    screen.getByRole("region", {
      name: "Household-size distribution",
    }),
  ).toBeTruthy();

  expect(
    screen.getByRole("region", {
      name: "Sex distribution",
    }),
  ).toBeTruthy();

  expect(screen.getByText("75+ (classification pending)")).toBeTruthy();

  expect(screen.queryByRole("heading", { name: "Quick actions" })).toBeNull();

  openSection("Living conditions");

  expect(
    screen.getByRole("region", {
      name: "Household water sources",
    }),
  ).toBeTruthy();

  expect(
    screen.getByRole("region", {
      name: "Household sanitation",
    }),
  ).toBeTruthy();

  expect(
    screen.getByRole("heading", { name: "Housing overview" }),
  ).toBeTruthy();

  openSection("Data quality");

  expect(
    screen.getByRole("region", {
      name: "Missing and unverified data",
    }),
  ).toBeTruthy();

  expect(screen.getByText("Residents missing birthdate")).toBeTruthy();

  expect(
    screen
      .getByRole("link", {
        name: "Property locations",
      })
      .getAttribute("href"),
  ).toBe("/gis/properties");

  openSection("Activity");

  expect(screen.getByRole("heading", { name: "Recent activity" })).toBeTruthy();

  expect(
    screen.getByRole("region", { name: "Primary statistics" }),
  ).toBeTruthy();

  openSection("Summary");

  expect(screen.getByRole("heading", { name: "Quick actions" })).toBeTruthy();
});

test("legacy overview responses do not crash when newer analytics are absent", async () => {
  mockOverview({
    as_of: "2026-11-22",
    registered_persons: 2,
    verified_residents: 1,
    active_households: 1,
    housing_units: 1,
    occupied_units: 0,
    mapped_units: null,
    age_groups: { "0-14": 1, "Not recorded": 1 },
    residency: { Resident: 1, "Pending classification": 1 },
    sex: { Female: 1, "Other or not recorded": 1 },
  });

  renderDashboard();

  const statistics = await screen.findByRole("region", {
    name: "Primary statistics",
  });

  expect(within(statistics).getByText("2")).toBeTruthy();

  expect(
    within(statistics).getByText("Family count unavailable for this account"),
  ).toBeTruthy();

  const unavailable =
    "This analytics group is unavailable from the current backend version.";

  openSection("Demographics");

  expect(screen.getAllByText(unavailable)).toHaveLength(1);

  openSection("Living conditions");

  expect(screen.getAllByText(unavailable)).toHaveLength(2);

  openSection("Data quality");

  expect(screen.getAllByText(unavailable)).toHaveLength(1);
});

test("recorded locations distinguish a known zero from unavailable data", async () => {
  mockOverview({
    ...overview,
    mapped_units: 0,
  });

  renderDashboard();

  const statistics = await screen.findByRole("region", {
    name: "Primary statistics",
  });

  const locations = within(statistics).getByRole("link", {
    name: /Units with recorded locations/,
  });

  expect(within(locations).getByText("0")).toBeTruthy();

  expect(
    within(locations).queryByText("Location count unavailable"),
  ).toBeNull();

  expect(
    within(locations).getByText("Includes locations awaiting verification"),
  ).toBeTruthy();
});

test("recent activity uses readable descriptions and retains audit navigation", async () => {
  mockOverview(overview, [
    {
      id: "synthetic-event-1",
      occurred_at: "2026-11-22T08:00:00Z",
      actor_username: "test-staff",
      action: "households.housingunit.archive",
      target_type: "households.housingunit",
      target_id: "synthetic-property-1",
    },
  ]);

  renderDashboard();

  await screen.findByRole("region", {
    name: "Primary statistics",
  });

  openSection("Activity");

  expect(await screen.findByText("Housing unit archived")).toBeTruthy();

  expect(screen.getByText("test-staff")).toBeTruthy();

  expect(screen.queryByText("synthetic-property-1")).toBeNull();

  expect(
    screen
      .getByRole("link", {
        name: /View activity log/,
      })
      .getAttribute("href"),
  ).toBe("/audit");
});
