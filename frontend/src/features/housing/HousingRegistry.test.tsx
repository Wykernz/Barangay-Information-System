// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { api } from "../../api";
import { HousingUnitDetail, HousingUnitDirectory } from "./HousingRegistry";
import { BUILDING_USE_OPTIONS } from "../profiling/buildingUses";

vi.mock("../../api", () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test.each(BUILDING_USE_OPTIONS)(
  "registration saves %s and reloads its database classification",
  async (building_use) => {
    let saved: Record<string, unknown> | null = null;
    vi.mocked(api.get).mockImplementation(
      async (url) =>
        ({
          data:
            url === "housing-units/"
              ? {
                  count: saved ? 1 : 0,
                  next: null,
                  previous: null,
                  results: saved ? [saved] : [],
                }
              : {},
        }) as never,
    );
    vi.mocked(api.post).mockImplementation(async (_url, payload) => {
      saved = {
        ...(payload as Record<string, unknown>),
        id: "synthetic-created",
        reference: "HU-SYNTHETIC",
        is_active: true,
      };
      return { data: saved };
    });
    render(
      <MemoryRouter>
        <HousingUnitDirectory />
      </MemoryRouter>,
    );
    await screen.findByText("No housing units recorded");
    fireEvent.click(screen.getByRole("button", { name: /add housing unit/i }));
    expect(
      (screen.getByLabelText("Building use") as HTMLSelectElement).value,
    ).toBe("Not recorded");
    fireEvent.change(screen.getByLabelText("Housing unit label"), {
      target: { value: "Synthetic classified unit" },
    });
    fireEvent.change(screen.getByLabelText("Building use"), {
      target: { value: building_use },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save housing unit" }));
    await screen.findByText("HU-SYNTHETIC");
    const row = screen.getByText("HU-SYNTHETIC").closest("tr")!;
    expect(within(row).getAllByRole("cell")[5].textContent).toBe(building_use);
    expect(saved).toMatchObject({
      building_use,
      property_type: "PRIVATE_HOME",
    });
    expect(api.get).toHaveBeenCalledWith(
      "housing-units/",
      expect.objectContaining({ params: expect.objectContaining({ page: 1 }) }),
    );
  },
);

test("building-use filter queries the server, resets pagination and cancels stale reads", async () => {
  vi.mocked(api.get).mockImplementation(
    async (url, config) =>
      ({
        data:
          url === "housing-units/"
            ? {
                count: 51,
                next:
                  (config?.params as { page?: number })?.page === 1
                    ? "?page=2"
                    : null,
                previous: null,
                results: [],
              }
            : {},
      }) as never,
  );
  render(
    <MemoryRouter>
      <HousingUnitDirectory />
    </MemoryRouter>,
  );
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith("housing-units/", expect.any(Object)),
  );
  const initial = vi
    .mocked(api.get)
    .mock.calls.find(([url]) => url === "housing-units/")?.[1]?.signal;
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Next" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith(
      "housing-units/",
      expect.objectContaining({ params: { page: 2, search: "" } }),
    ),
  );
  fireEvent.change(screen.getByLabelText("Filter building use"), {
    target: { value: "Mixed-Use" },
  });
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith(
      "housing-units/",
      expect.objectContaining({
        params: { page: 1, search: "", building_use: "Mixed-Use" },
        signal: expect.any(AbortSignal),
      }),
    ),
  );
  expect(initial?.aborted).toBe(true);
  fireEvent.change(screen.getByLabelText("Filter building use"), {
    target: { value: "" },
  });
  await waitFor(() =>
    expect(
      vi
        .mocked(api.get)
        .mock.calls.filter(([url]) => url === "housing-units/")
        .at(-1)?.[1]?.params,
    ).toEqual({ page: 1, search: "" }),
  );
});

test("details show confirmed building use after editing and a fresh server reload", async () => {
  let current = {
    id: "synthetic-detail",
    reference: "HU-DETAIL",
    label: "Synthetic detail",
    house_number: "",
    address_text: "",
    property_type: "RENTAL_PROPERTY",
    building_use: "Residential",
    is_active: true,
  };
  vi.mocked(api.get).mockImplementation(
    async (url) =>
      ({
        data:
          url === "housing-units/synthetic-detail/"
            ? current
            : { results: [], next: null },
      }) as never,
  );
  vi.mocked(api.patch).mockImplementation(async (_url, payload) => {
    current = { ...current, ...(payload as Partial<typeof current>) };
    return { data: current };
  });
  const detail = () => (
    <MemoryRouter initialEntries={["/housing/synthetic-detail"]}>
      <Routes>
        <Route path="/housing/:id" element={<HousingUnitDetail />} />
      </Routes>
    </MemoryRouter>
  );
  const first = render(detail());
  expect(await screen.findByText("Residential")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit housing details" }));
  fireEvent.change(screen.getByLabelText("Building use"), {
    target: { value: "Mixed-Use" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save housing details" }));
  await screen.findByText("Housing details saved.");
  expect(screen.getByText("Building use").nextElementSibling?.textContent).toBe(
    "Mixed-Use",
  );
  first.unmount();
  render(detail());
  expect(await screen.findByText("Mixed-Use")).toBeTruthy();
  expect(screen.getByText("Rental property")).toBeTruthy();
});

test("directory reads database units and creates with CSRF before refreshing", async () => {
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === "housing-units/")
      return {
        data: {
          count: 1,
          next: null,
          previous: null,
          results: [
            {
              id: "unit-1",
              reference: "HU-1",
              label: "Actual home",
              house_number: "12-A",
              address_text: "Payahan",
              is_active: true,
            },
          ],
        },
      } as never;
    return {
      data: { housing_units: 1, occupied_units: 1, mapped_units: 1 },
    } as never;
  });
  vi.mocked(api.post).mockResolvedValue({ data: { id: "unit-2" } });
  render(
    <MemoryRouter>
      <HousingUnitDirectory />
    </MemoryRouter>,
  );
  expect(await screen.findByText("HU-1")).toBeTruthy();
  expect(screen.getByText("12-A")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /add housing unit/i }));
  fireEvent.change(screen.getByLabelText("Housing unit label"), {
    target: { value: "New home" },
  });
  fireEvent.change(screen.getByLabelText("Property type"), {
    target: { value: "RENTAL_PROPERTY" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save housing unit" }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      "housing-units/",
      {
        label: "New home",
        house_number: "",
        address_text: "",
        purok_sitio: "",
        property_type: "RENTAL_PROPERTY",
        building_use: "Not recorded",
      },
      { signal: expect.any(AbortSignal) },
    ),
  );
  expect(api.get).toHaveBeenCalledWith("auth/csrf/", {
    signal: expect.any(AbortSignal),
  });
});

test("unit detail shows effective occupancy and links to the household and map", async () => {
  const id = "unit-id";
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === "auth/csrf/") return { data: {} } as never;
    if (url === `housing-units/${id}/`)
      return {
        data: {
          id,
          reference: "HU-42",
          label: "Recorded home",
          house_number: "42",
          address_text: "Payahan",
          purok_sitio: "Purok 1",
          is_active: true,
        },
      } as never;
    if (url === "household-occupancies/")
      return {
        data: {
          results: [
            {
              id: "occ-1",
              household: "house-id",
              housing_unit: id,
              valid_from: "2020-01-01",
              valid_to: null,
            },
          ],
          next: null,
        },
      } as never;
    if (url === "households/")
      return {
        data: {
          results: [
            {
              id: "house-id",
              reference: "HH-1",
              label: "Sample household",
              is_active: true,
            },
          ],
          next: null,
        },
      } as never;
    if (url === "gis/households/")
      return {
        data: {
          results: [
            {
              id: "house-id",
              location: {
                id: "loc-1",
                latitude: 12,
                longitude: 124,
                source: "staff",
                accuracy_m: null,
                verification_status: "verified",
              },
            },
          ],
          next: null,
        },
      } as never;
    throw new Error(`Unexpected URL: ${url}`);
  });
  render(
    <MemoryRouter initialEntries={[`/housing/${id}`]}>
      <Routes>
        <Route path="/housing/:id" element={<HousingUnitDetail />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(await screen.findByText("Sample household")).toBeTruthy();
  expect(screen.getByText("Purok 1")).toBeTruthy();
  vi.mocked(api.patch).mockResolvedValue({
    data: {
      id,
      reference: "HU-42",
      label: "Recorded home",
      house_number: "42",
      address_text: "Payahan",
      purok_sitio: "Purok 2",
      is_active: true,
    },
  } as never);
  fireEvent.change(screen.getByLabelText("Update recorded purok"), {
    target: { value: "Purok 2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save recorded purok" }));
  await waitFor(() =>
    expect(api.patch).toHaveBeenCalledWith(
      `housing-units/${id}/`,
      {
        purok_sitio: "Purok 2",
      },
      { signal: expect.any(AbortSignal) },
    ),
  );
  expect(
    screen.getByRole("link", { name: /view household/i }).getAttribute("href"),
  ).toBe("/households/house-id");
  expect(
    screen.getByRole("link", { name: /view on map/i }).getAttribute("href"),
  ).toBe("/gis?household=house-id");
});

test("leaving housing creation during CSRF preparation cannot create a late property", async () => {
  let resolve!: (value: { data: object }) => void;
  const pending = new Promise<{ data: object }>((done) => {
    resolve = done;
  });
  vi.mocked(api.get).mockImplementation(async (url) =>
    url === "auth/csrf/"
      ? pending
      : {
          data:
            url === "housing-units/"
              ? { count: 0, results: [], next: null, previous: null }
              : {},
        },
  );
  const view = render(
    <MemoryRouter>
      <HousingUnitDirectory />
    </MemoryRouter>,
  );
  await screen.findByText("No housing units recorded");
  fireEvent.click(screen.getByRole("button", { name: /Add housing unit/i }));
  fireEvent.change(screen.getByLabelText("Housing unit label"), {
    target: { value: "Synthetic pending property" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save housing unit" }));
  const csrf = vi
    .mocked(api.get)
    .mock.calls.find(([url]) => url === "auth/csrf/")!;
  view.unmount();
  expect(csrf[1]?.signal?.aborted).toBe(true);
  await act(async () => resolve({ data: {} }));
  expect(api.post).not.toHaveBeenCalled();
});

test("housing search and status filters query all server pages and keep property links", async () => {
  vi.mocked(api.get).mockImplementation(async (url, config) => {
    if (url === "overview/")
      return {
        data: { housing_units: 40, occupied_units: 20, mapped_units: 10 },
      } as never;
    const params = config?.params as {
      search: string;
      is_active?: boolean;
      page: number;
    };
    return {
      data: {
        count: params.search ? 1 : 40,
        next: params.search ? null : "?page=2",
        previous: null,
        results: [
          {
            id: "property-remote",
            reference: "HU-REMOTE",
            label: params.search
              ? "Found beyond first page"
              : "First page unit",
            house_number: "88",
            address_text: "",
            is_active: false,
          },
        ],
      },
    } as never;
  });
  render(
    <MemoryRouter>
      <HousingUnitDirectory />
    </MemoryRouter>,
  );
  await screen.findByText("First page unit");
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith(
      "housing-units/",
      expect.objectContaining({ params: { page: 2, search: "" } }),
    ),
  );
  fireEvent.change(screen.getByLabelText("Search housing units"), {
    target: { value: "Remote" },
  });
  fireEvent.change(screen.getByLabelText("Record status"), {
    target: { value: "inactive" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Search all housing units" }),
  );
  await screen.findByText("Found beyond first page");
  expect(api.get).toHaveBeenCalledWith(
    "housing-units/",
    expect.objectContaining({
      params: { page: 1, search: "Remote", is_active: false },
    }),
  );
  expect(
    screen
      .getByRole("link", { name: "View on property map" })
      .getAttribute("href"),
  ).toBe("/gis/properties?property=property-remote");
  expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
});

test("housing directory failure exposes retry and never presents a false empty state", async () => {
  vi.mocked(api.get).mockRejectedValue(new Error("unavailable"));
  render(
    <MemoryRouter>
      <HousingUnitDirectory />
    </MemoryRouter>,
  );
  await screen.findByRole("alert");
  expect(screen.queryByText("No housing units recorded")).toBeNull();
  vi.mocked(api.get).mockImplementation(
    async (url) =>
      ({
        data:
          url === "housing-units/"
            ? { count: 0, results: [], next: null, previous: null }
            : {},
      }) as never,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Retry housing directory" }),
  );
  await screen.findByText("No housing units recorded");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("saved housing metadata updates the profile and serializes with purok edits", async () => {
  const unit = {
    id: "synthetic-editor-unit",
    reference: "HU-SYNTHETIC",
    label: "Synthetic original property",
    house_number: "S-1",
    address_text: "",
    purok_sitio: "",
    property_type: "PRIVATE_HOME",
    is_active: true,
  };
  vi.mocked(api.get).mockImplementation(async (url) => ({
    data:
      url === `housing-units/${unit.id}/` ? unit : { results: [], next: null },
  }));
  let resolve!: (response: { data: typeof unit }) => void;
  vi.mocked(api.patch).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  render(
    <MemoryRouter initialEntries={[`/housing/${unit.id}`]}>
      <Routes>
        <Route path="/housing/:id" element={<HousingUnitDetail />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Edit housing details" }),
  );
  fireEvent.change(screen.getByLabelText("Housing unit label"), {
    target: { value: "Synthetic corrected property" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save housing details" }));
  await waitFor(() =>
    expect(api.patch).toHaveBeenCalledWith(
      `housing-units/${unit.id}/`,
      { label: "Synthetic corrected property" },
      { signal: expect.any(AbortSignal) },
    ),
  );
  expect(
    (
      screen.getByRole("button", {
        name: "Save recorded purok",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  await act(async () =>
    resolve({ data: { ...unit, label: "Synthetic corrected property" } }),
  );
  expect(
    screen.getByRole("heading", { name: "Synthetic corrected property" }),
  ).toBeTruthy();
  expect(screen.getByText(unit.reference, { selector: "dd" })).toBeTruthy();
  expect(
    (
      screen.getByRole("button", {
        name: "Save recorded purok",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
});

test("denied occupancy access does not block housing details or imply an empty property", async () => {
  const unit = {
    id: "synthetic-view-unit",
    reference: "HU-SYNTHETIC",
    label: "Synthetic restricted relationship property",
    is_active: true,
  };
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === "household-occupancies/")
      throw new Error("synthetic permission denial");
    return {
      data:
        url === `housing-units/${unit.id}/`
          ? unit
          : { results: [], next: null },
    };
  });
  render(
    <MemoryRouter initialEntries={[`/housing/${unit.id}`]}>
      <Routes>
        <Route path="/housing/:id" element={<HousingUnitDetail />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(await screen.findByRole("heading", { name: unit.label })).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Edit housing details" }),
  ).toBeTruthy();
  expect(
    screen.getByText(/no vacancy or household count has been inferred/),
  ).toBeTruthy();
  expect(
    screen.queryByText(
      "No effective household occupancy is recorded for this unit.",
    ),
  ).toBeNull();
});
