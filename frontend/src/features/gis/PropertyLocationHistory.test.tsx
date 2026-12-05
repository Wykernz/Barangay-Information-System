// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { api } from "../../api";
import PropertyLocationHistory from "./PropertyLocationHistory";

vi.mock("../../api", () => ({ api: { get: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const revision = (id: string, superseded_by: string | null) => ({
  id,
  housing_unit: "synthetic-property",
  geometry: { type: "Point", coordinates: [2.5, 1.25] },
  source: id === "old" ? "Synthetic older survey" : "Synthetic current survey",
  collection_method: "Synthetic field selection",
  source_crs: "EPSG:4326",
  accuracy_m: "12.00",
  verification_status: "unverified",
  superseded_by,
  created_at: id === "old" ? "2025-01-01T00:00:00Z" : "2026-01-01T00:00:00Z",
  verified_at: null,
});

test("history reads all protected pages and labels superseded points", async () => {
  vi.mocked(api.get).mockImplementation(async (_path, options) => ({
    data:
      (options?.params as { page?: number } | undefined)?.page === 1
        ? { results: [revision("current", null)], next: "next-page" }
        : { results: [revision("old", "current")], next: null },
  }));
  render(<PropertyLocationHistory propertyId="synthetic-property" />);
  const history = screen.getByRole("region", {
    name: "Property location history",
  });
  expect(
    await within(history).findByText("Synthetic older survey", {
      exact: false,
    }),
  ).toBeTruthy();
  expect(within(history).getByText("Current revision")).toBeTruthy();
  expect(within(history).getByText("Superseded revision")).toBeTruthy();
  expect(
    within(history).getAllByText(/Synthetic field selection/),
  ).toHaveLength(2);
  expect(vi.mocked(api.get)).toHaveBeenCalledWith(
    "housing-locations/",
    expect.objectContaining({
      params: { housing_unit: "synthetic-property", page: 2 },
    }),
  );
});

test("denied history stays unavailable rather than showing zero revisions", async () => {
  vi.mocked(api.get).mockRejectedValue(new Error("Denied"));
  render(<PropertyLocationHistory propertyId="synthetic-property" />);
  expect(await screen.findByText(/Location history unavailable/)).toBeTruthy();
  expect(screen.queryByText(/No location revision is recorded/)).toBeNull();
});
