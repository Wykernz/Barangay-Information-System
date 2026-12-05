// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { api } from "../../../api";
import type { RecordRow } from "../../../demo/catalog";
import { ResidentProfileDetails } from "./ResidentProfileDetails";

vi.mock("../../../api", () => ({ api: { get: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const resident = {
  id: "synthetic-resident",
  name: "Synthetic Resident",
  _storage: "database",
} as RecordRow;

test("only current memberships on any page link back to the map", async () => {
  vi.mocked(api.get).mockImplementation(async (path, options) => ({
    data: {
      results:
        path === "household-memberships/"
          ? (options?.params as { page?: number })?.page === 1
            ? [
                {
                  id: "historical",
                  household: "old-household",
                  relationship: "Member",
                  is_head: false,
                  valid_from: "2025-01-01",
                  valid_to: "2025-12-31",
                },
              ]
            : [
                {
                  id: "current",
                  household: "current-household",
                  relationship: "Member",
                  is_head: false,
                  valid_from: "2026-01-01",
                  valid_to: null,
                },
              ]
          : [],
      next:
        path === "household-memberships/" &&
        (options?.params as { page?: number })?.page === 1
          ? "page-2"
          : null,
    },
  }));
  render(
    <MemoryRouter>
      <ResidentProfileDetails resident={resident} relationship="Member" />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Household Membership" }));
  const map = await screen.findByRole("link", {
    name: "View current household on map",
  });
  expect(map.getAttribute("href")).toBe("/gis?household=current-household");
  const old = screen.getByText(/Historical/).closest("article");
  expect(old).toBeTruthy();
  expect(within(old!).queryByRole("link", { name: /on map/ })).toBeNull();
});

test("local sample resident has no database map link", () => {
  render(
    <MemoryRouter>
      <ResidentProfileDetails
        resident={{ ...resident, _storage: "sample" } as RecordRow}
        relationship="Member"
      />
    </MemoryRouter>,
  );
  expect(screen.queryByRole("link", { name: /on map/ })).toBeNull();
  expect(api.get).not.toHaveBeenCalled();
});
