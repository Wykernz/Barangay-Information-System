// @vitest-environment jsdom
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../api";
import FamilyRegistry from "./FamilyRegistry";

vi.mock("../../api", () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
}));
afterEach(cleanup);
const family = {
  id: "f1",
  household: "h1",
  label: "Family 1",
  is_active: true,
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.get).mockImplementation(async (url) => ({
    data: {
      next: null,
      results:
        url === "families/"
          ? [family]
          : url === "households/"
            ? [
                {
                  id: "h1",
                  label: "Synthetic home",
                  reference: "HH-TEST",
                  is_active: true,
                },
              ]
            : url === "residents/"
              ? [
                  {
                    id: "r1",
                    given_name: "Synthetic",
                    family_name: "Person",
                    reference: "R-TEST",
                  },
                ]
              : url === "household-memberships/"
                ? [
                    {
                      id: "m1",
                      household: "h1",
                      resident: "r1",
                      family: "f1",
                      valid_from: "2026-01-01",
                      valid_to: null,
                      relationship: "Member",
                    },
                  ]
                : [],
    },
  }));
});
it("loads persisted families and shows their household members and history", async () => {
  render(
    <MemoryRouter>
      <FamilyRegistry />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Family 1" }));
  expect(screen.getByRole("heading", { name: "Current members (1)" })).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Person, Synthetic (R-TEST)" }),
  ).toBeTruthy();
  expect(screen.getByText("Ended membership history")).toBeTruthy();
});
it("opens a linked family and returns to its household map", async () => {
  render(
    <MemoryRouter initialEntries={["/families?family=f1"]}>
      <FamilyRegistry />
    </MemoryRouter>,
  );
  const link = await screen.findByRole("link", {
    name: "View family household on map",
  });
  expect(link.getAttribute("href")).toBe("/gis?household=h1");
});
it("does not announce a successful save when the API rejects a family", async () => {
  vi.mocked(api.post).mockRejectedValue(new Error("unavailable"));
  render(
    <MemoryRouter>
      <FamilyRegistry householdId="h1" />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Add family" }));
  fireEvent.change(screen.getByLabelText("Family label"), {
    target: { value: "Family 2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save family" }));
  await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
  expect(screen.queryByText("Family saved to the database.")).toBeNull();

  expect(
    await screen.findByRole("region", {
      name: "Family operation review",
    }),
  ).toBeTruthy();

  expect(screen.getByText("Review required")).toBeTruthy();
  expect(screen.queryByLabelText("Family label")).toBeNull();

  const review = await screen.findByRole("button", {
    name: "I reviewed the refreshed records",
  });

  await waitFor(() => {
    expect((review as HTMLButtonElement).disabled).toBe(false);
  });

  const add = screen.getByRole("button", {
    name: "Add family",
  });

  expect((add as HTMLButtonElement).disabled).toBe(true);

  fireEvent.click(add);
  expect(screen.queryByLabelText("Family label")).toBeNull();
  expect(api.post).toHaveBeenCalledTimes(1);

  fireEvent.click(review);

  await waitFor(() => {
    expect((screen.getByRole("button", {
      name: "Add family",
    }) as HTMLButtonElement).disabled).toBe(false);
  });

  fireEvent.click(screen.getByRole("button", {
    name: "Add family",
  }));

  expect(screen.getByLabelText("Family label")).toBeTruthy();
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Family saved to the database.")).toBeNull();
});

it("a directly linked family defaults assignments to that family", async () => {
  render(
    <MemoryRouter initialEntries={["/families?family=f1"]}>
      <FamilyRegistry />
    </MemoryRouter>,
  );
  await screen.findByRole("heading", { name: "Current members (1)" });
  expect((screen.getByLabelText("Family") as HTMLSelectElement).value).toBe(
    "f1",
  );
});

it("family filtering has a recoverable empty state", async () => {
  render(
    <MemoryRouter>
      <FamilyRegistry />
    </MemoryRouter>,
  );
  await screen.findByRole("button", { name: "Family 1" });
  fireEvent.change(screen.getByLabelText("Search families"), {
    target: { value: "unknown-family" },
  });
  expect(screen.getByText("No families match these filters.")).toBeTruthy();
  fireEvent.click(screen.getByText("Clear family filters"));
  expect(screen.getByRole("button", { name: "Family 1" })).toBeTruthy();
});

it("failed registry refresh clears prior rows without claiming there are no families", async () => {
  render(
    <MemoryRouter>
      <FamilyRegistry />
    </MemoryRouter>,
  );
  await screen.findByRole("button", { name: "Family 1" });
  vi.mocked(api.get).mockRejectedValue(
    new Error("synthetic permission failure"),
  );
  fireEvent.click(screen.getByText("Refresh registry"));
  await screen.findByRole("alert");
  expect(screen.queryByRole("button", { name: "Family 1" })).toBeNull();
  expect(screen.queryByText("No database families registered.")).toBeNull();
});

it("leaving during CSRF preparation aborts the request and cannot start a late mutation", async () => {
  const get = vi.mocked(api.get).getMockImplementation()!;
  let resolve!: (response: { data: object }) => void;
  const pending = new Promise<{ data: object }>((done) => {
    resolve = done;
  });
  vi.mocked(api.get).mockImplementation(async (url, config) =>
    url === "auth/csrf/" ? pending : get(url, config),
  );
  const view = render(
    <MemoryRouter>
      <FamilyRegistry householdId="h1" />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Add family" }));
  fireEvent.change(screen.getByLabelText("Family label"), {
    target: { value: "Synthetic second family" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save family" }));
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith("auth/csrf/", {
      signal: expect.any(AbortSignal),
    }),
  );
  const call = vi
    .mocked(api.get)
    .mock.calls.find(([url]) => url === "auth/csrf/")!;
  view.unmount();
  expect(call[1]?.signal?.aborted).toBe(true);
  await act(async () => resolve({ data: {} }));
  expect(api.post).not.toHaveBeenCalled();
});
