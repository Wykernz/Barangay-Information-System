// @vitest-environment jsdom
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { api } from "../../api";
import HouseholdAssignments from "./HouseholdAssignments";

vi.mock("../../api", () => ({
  api: { get: vi.fn(), post: vi.fn() },
}));

const page = (results: unknown[]) => ({ data: { results, next: null } });

beforeEach(() => {
  vi.mocked(api.post).mockResolvedValue({ data: {} });
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === "auth/csrf/") return { data: {} };
    if (url === "household-memberships/")
      return page([
        {
          id: "membership-1",
          resident: "resident-1",
          household: "household-1",
          relationship: "Child",
          occupancy_type: "FAMILY_MEMBER",
          is_head: false,
          valid_from: "2026-01-01",
          valid_to: null,
        },
      ]);
    if (url === "household-occupancies/")
      return page([
        {
          id: "occupancy-1",
          household: "household-1",
          housing_unit: "unit-1",
          valid_from: "2026-01-01",
          valid_to: null,
        },
      ]);
    if (url === "residents/")
      return page([
        {
          id: "resident-1",
          reference: "RES-001",
          given_name: "Ana",
          middle_name: "",
          family_name: "Synthetic",
          suffix: "",
        },
        {
          id: "resident-2",
          reference: "RES-002",
          given_name: "Ben",
          middle_name: "",
          family_name: "Example",
          suffix: "",
        },
      ]);
    if (url === "households/")
      return page([
        {
          id: "household-1",
          reference: "HH-001",
          label: "Source",
          is_active: true,
        },
        {
          id: "household-2",
          reference: "HH-002",
          label: "Destination",
          is_active: true,
        },
      ]);
    if (url === "housing-units/")
      return page([
        {
          id: "unit-1",
          reference: "HU-001",
          label: "First unit",
          is_active: true,
        },
        {
          id: "unit-2",
          reference: "HU-002",
          label: "Second unit",
          is_active: true,
        },
      ]);
    throw new Error(`Unexpected URL: ${url}`);
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("shows persisted assignments and posts member and housing workflow actions", async () => {
  render(
    <MemoryRouter>
      <HouseholdAssignments householdId="household-1" />
    </MemoryRouter>,
  );

  expect((await screen.findAllByText("Synthetic, Ana")).length).toBeGreaterThan(
    0,
  );
  expect(screen.getByText(/Currently assigned to First unit/)).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Resident"), {
    target: { value: "resident-2" },
  });
  fireEvent.change(screen.getByLabelText("Relationship"), {
    target: { value: "Sibling" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Assign resident" }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      "households/household-1/members/",
      {
        resident: "resident-2",
        relationship: "Sibling",
        occupancy_type: "FAMILY_MEMBER",
        is_head: false,
        effective_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      },
      { signal: expect.any(AbortSignal) },
    ),
  );

  await screen.findByText(/Member assignment saved/);
  await screen.findByRole("button", { name: "Move household" });

  fireEvent.change(screen.getByLabelText("Housing unit"), {
    target: { value: "unit-2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Move household" }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      "households/household-1/move/",
      {
        housing_unit: "unit-2",
        effective_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      },
      { signal: expect.any(AbortSignal) },
    ),
  );
});

test("uses the transactional transfer endpoint for a current member", async () => {
  render(
    <MemoryRouter>
      <HouseholdAssignments householdId="household-1" />
    </MemoryRouter>,
  );
  await screen.findAllByText("Synthetic, Ana");
  fireEvent.change(screen.getByLabelText("Open membership"), {
    target: { value: "membership-1" },
  });
  fireEvent.change(screen.getByLabelText("Transfer destination"), {
    target: { value: "household-2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Transfer member" }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      "household-memberships/membership-1/transfer/",
      expect.objectContaining({
        destination_household: "household-2",
        relationship: "Child",
        occupancy_type: "FAMILY_MEMBER",
        is_head: false,
      }),
      { signal: expect.any(AbortSignal) },
    ),
  );
});

test("a failed assignment load offers retry without claiming the household is empty", async () => {
  const get = vi.mocked(api.get).getMockImplementation()!;
  vi.mocked(api.get).mockRejectedValue(new Error("synthetic denial"));
  render(
    <MemoryRouter>
      <HouseholdAssignments householdId="household-1" />
    </MemoryRouter>,
  );
  await screen.findByRole("alert");
  expect(screen.queryByText("No current housing unit is assigned.")).toBeNull();
  expect(screen.queryByRole("button", { name: "Assign resident" })).toBeNull();
  vi.mocked(api.get).mockImplementation(get);
  fireEvent.click(
    screen.getByRole("button", { name: "Retry household assignments" }),
  );
  await screen.findAllByText("Synthetic, Ana");
});

test("switching households aborts a pending load and discards its late data", async () => {
  const get = vi.mocked(api.get).getMockImplementation()!;
  let resolve!: (value: ReturnType<typeof page>) => void;
  const pending = new Promise<ReturnType<typeof page>>((done) => {
    resolve = done;
  });
  vi.mocked(api.get).mockImplementation(async (url, config) =>
    url === "household-memberships/" &&
    (config?.params as Record<string, string> | undefined)?.household ===
      "household-1"
      ? pending
      : get(url, config),
  );
  const view = render(
    <MemoryRouter>
      <HouseholdAssignments householdId="household-1" />
    </MemoryRouter>,
  );
  const old = vi
    .mocked(api.get)
    .mock.calls.find(([url]) => url === "household-memberships/")!;
  view.rerender(
    <MemoryRouter>
      <HouseholdAssignments householdId="household-2" />
    </MemoryRouter>,
  );
  expect(old[1]?.signal?.aborted).toBe(true);
  await screen.findAllByText("Synthetic, Ana");
  await act(async () => resolve(page([])));
  expect(screen.getAllByText("Synthetic, Ana").length).toBeGreaterThan(0);
});

test("leaving during CSRF preparation prevents a late household mutation", async () => {
  const get = vi.mocked(api.get).getMockImplementation()!;
  let resolve!: (value: { data: object }) => void;
  const pending = new Promise<{ data: object }>((done) => {
    resolve = done;
  });
  vi.mocked(api.get).mockImplementation(async (url, config) =>
    url === "auth/csrf/" ? pending : get(url, config),
  );
  const view = render(
    <MemoryRouter>
      <HouseholdAssignments householdId="household-1" />
    </MemoryRouter>,
  );
  await screen.findAllByText("Synthetic, Ana");
  fireEvent.change(screen.getByLabelText("Resident"), {
    target: { value: "resident-2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Assign resident" }));
  const csrf = vi
    .mocked(api.get)
    .mock.calls.find(([url]) => url === "auth/csrf/")!;
  view.unmount();
  expect(csrf[1]?.signal?.aborted).toBe(true);
  await act(async () => resolve({ data: {} }));
  expect(api.post).not.toHaveBeenCalled();
});
