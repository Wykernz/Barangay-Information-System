// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../api";
import { DemoProvider } from "../../demo/store";
import { ProfilingPage, ProfilingProvider } from "./Profiling";

vi.mock("../../api", () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
}));
let assignedUnit: string;
let familyCount: number;
const household = {
  id: "h1",
  reference: "HH-SYNTHETIC",
  label: "Synthetic shared household",
  is_active: true,
  water_source: "LEVEL_I",
  sanitation_type: "CLOSED_PIT",
};
const units = [
  {
    id: "u1",
    reference: "HU-SYNTHETIC-1",
    label: "First synthetic property",
    is_active: true,
  },
  {
    id: "u2",
    reference: "HU-SYNTHETIC-2",
    label: "Second synthetic property",
    is_active: true,
  },
];
const firstFamily = {
  id: "f1",
  household: "h1",
  label: "Synthetic family one",
  is_active: true,
};
const secondFamily = {
  id: "f2",
  household: "h1",
  label: "Synthetic family two",
  is_active: true,
};
beforeEach(() => {
  vi.resetAllMocks();
  assignedUnit = "u1";
  familyCount = 1;
  vi.mocked(api.get).mockImplementation(async (url) => {
    const results =
      url === "households/"
        ? [household]
        : url === "housing-units/"
          ? units
          : url === "families/"
            ? familyCount === 1
              ? [firstFamily]
              : [firstFamily, secondFamily]
            : url === "household-memberships/"
              ? [
                  {
                    id: "m1",
                    household: "h1",
                    resident: "r1",
                    family: "f1",
                    relationship: "Member",
                    is_head: false,
                    occupancy_type: "FAMILY_MEMBER",
                    valid_from: "2020-01-01",
                    valid_to: null,
                  },
                ]
              : url === "household-occupancies/"
                ? [
                    {
                      id: "o1",
                      household: "h1",
                      housing_unit: assignedUnit,
                      valid_from: "2020-01-01",
                      valid_to: null,
                    },
                  ]
                : url === "residents/"
                  ? [
                      {
                        id: "r1",
                        reference: "RES-SYNTHETIC",
                        given_name: "Synthetic",
                        family_name: "Person",
                        verification_status: "unverified",
                      },
                    ]
                  : [];
    return {
      data: { results, count: results.length, next: null, previous: null },
    };
  });
  vi.mocked(api.post).mockImplementation(async (url) => {
    if (url === "households/h1/move/") {
      assignedUnit = "u2";
      return { data: {} };
    }
    if (url === "families/") {
      familyCount = 2;
      return { data: secondFamily };
    }
    throw new Error(`Unexpected synthetic mutation: ${url}`);
  });
});
afterEach(cleanup);

test("denied relationship reads show unavailable rather than empty household totals", async () => {
  const get = vi.mocked(api.get).getMockImplementation()!;
  vi.mocked(api.get).mockImplementation(async (url, config) => {
    if (url === "household-memberships/")
      throw new Error("synthetic permission denial");
    return get(url, config);
  });
  const { Route, Routes } = await import("react-router-dom");
  render(
    <MemoryRouter initialEntries={["/households/h1"]}>
      <DemoProvider emptyProfiling persistResidents persistHouseholds>
        <ProfilingProvider empty persist>
          <Routes>
            <Route
              path="/households/:id"
              element={<ProfilingPage module="households" />}
            />
          </Routes>
        </ProfilingProvider>
      </DemoProvider>
    </MemoryRouter>,
  );
  await screen.findByText(
    "Household relationships could not be loaded. Refresh records to retry.",
  );
  for (const label of [
    "Members",
    "Families",
    "Household head",
    "Housing unit",
  ]) {
    expect(
      screen
        .getByText(label, { selector: "dt" })
        .parentElement?.querySelector("dd")
        ?.textContent?.trim(),
    ).toBe("Unavailable");
  }
});
function page(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <DemoProvider emptyProfiling persistResidents persistHouseholds>
        <ProfilingProvider empty persist>
          <ProfilingPage module="households" />
        </ProfilingProvider>
      </DemoProvider>
    </MemoryRouter>,
  );
}

test("the household directory uses its saved property label rather than missing material", async () => {
  page("/households");
  const property = await screen.findByRole("link", {
    name: "First synthetic property",
  });
  expect(property.getAttribute("href")).toBe("/housing/u1");
});

test("moving a household refreshes its parent summary as well as the assignment form", async () => {
  // ProfilingPage resolves detail IDs through its route; render the matched route.
  const { Route, Routes } = await import("react-router-dom");
  render(
    <MemoryRouter initialEntries={["/households/h1"]}>
      <DemoProvider emptyProfiling persistResidents persistHouseholds>
        <ProfilingProvider empty persist>
          <Routes>
            <Route
              path="/households/:id"
              element={<ProfilingPage module="households" />}
            />
          </Routes>
        </ProfilingProvider>
      </DemoProvider>
    </MemoryRouter>,
  );
  await screen.findByRole("link", { name: "First synthetic property" });
  await screen.findByRole("button", { name: "Move household" });
  fireEvent.change(screen.getByLabelText("Housing unit"), {
    target: { value: "u2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Move household" }));
  const link = await screen.findByRole("link", {
    name: "Second synthetic property",
  });
  expect(link.getAttribute("href")).toBe("/housing/u2");
});

test("creating a family updates the household's family count without a page reload", async () => {
  const { Route, Routes } = await import("react-router-dom");
  render(
    <MemoryRouter initialEntries={["/households/h1"]}>
      <DemoProvider emptyProfiling persistResidents persistHouseholds>
        <ProfilingProvider empty persist>
          <Routes>
            <Route
              path="/households/:id"
              element={<ProfilingPage module="households" />}
            />
          </Routes>
        </ProfilingProvider>
      </DemoProvider>
    </MemoryRouter>,
  );
  const registry = await screen.findByRole("region", {
    name: "Family registry",
  });
  fireEvent.click(
    await within(registry).findByRole("button", { name: "Add family" }),
  );
  fireEvent.change(within(registry).getByLabelText("Family label"), {
    target: { value: secondFamily.label },
  });
  fireEvent.click(
    within(registry).getByRole("button", { name: "Save family" }),
  );
  await waitFor(() =>
    expect(
      screen
        .getByText("Families", { selector: "dt" })
        .parentElement?.querySelector("dd")
        ?.textContent?.trim(),
    ).toBe("2"),
  );
});
