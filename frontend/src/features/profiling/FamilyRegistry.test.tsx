// @vitest-environment jsdom
import {
  cleanup,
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
  expect(screen.getByRole("heading", { name: "Current members" })).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Person, Synthetic (R-TEST)" }),
  ).toBeTruthy();
  expect(screen.getByText("Family membership history")).toBeTruthy();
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
  expect(screen.getByLabelText("Family label")).toBeTruthy();
});
