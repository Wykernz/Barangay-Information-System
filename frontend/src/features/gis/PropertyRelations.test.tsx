// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { api } from "../../api";
import PropertyRelations from "./PropertyRelations";
import type { MapHousehold } from "./api";
vi.mock("../../api", () => ({ api: { get: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const households = [1, 2].map((id) => ({
  id: `h${id}`,
  reference: `HH-SYNTHETIC-${id}`,
  label: `Synthetic household ${id}`,
  is_active: true,
})) as MapHousehold[];
test("shared-property family and current-resident reads are independently authorized and deduplicated", async () => {
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path === "families/")
      return {
        data: {
          results: [{ id: "f1", label: "Synthetic family", is_active: true }],
          next: null,
        },
      };
    if (path === "household-memberships/")
      return {
        data: {
          results: [
            { resident: "r1", valid_from: "2026-01-01", valid_to: null },
            {
              resident: "old",
              valid_from: "2025-01-01",
              valid_to: "2025-02-01",
            },
          ],
          next: null,
        },
      };
    return {
      data: {
        id: "r1",
        reference: "RES-SYNTHETIC",
        given_name: "Synthetic",
        family_name: "Person",
      },
    };
  });
  render(
    <MemoryRouter>
      <PropertyRelations households={households} />
    </MemoryRouter>,
  );
  expect(await screen.findByText("1 distinct current members.")).toBeTruthy();
  expect(
    screen.getByText("1 active family groups across linked households."),
  ).toBeTruthy();
  expect(
    screen
      .getByRole("link", { name: /Person, Synthetic/ })
      .getAttribute("href"),
  ).toBe("/residents/r1");
  expect(
    screen.getByRole("link", { name: "Synthetic family" }).getAttribute("href"),
  ).toBe("/families?family=f1");
  expect(
    vi.mocked(api.get).mock.calls.some(([path]) => path === "residents/old/"),
  ).toBe(false);
});
test("denied family/resident access is not reported as zero or replaced by private samples", async () => {
  vi.mocked(api.get).mockRejectedValue(new Error("Denied"));
  render(
    <MemoryRouter>
      <PropertyRelations households={households} />
    </MemoryRouter>,
  );
  expect(await screen.findByText(/Family details unavailable/)).toBeTruthy();
  expect(await screen.findByText(/Resident details unavailable/)).toBeTruthy();
  expect(screen.queryByText("0 distinct current members.")).toBeNull();
});
