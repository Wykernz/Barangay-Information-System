// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { api } from "../../api";
import FieldWorkspace from "./FieldWorkspace";
vi.mock("../../api", () => ({ api: { get: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function page() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <FieldWorkspace />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
test("field summary uses the protected database aggregate without invented sync counts", async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: {
      as_of: "2026-11-30",
      registered_persons: 23,
      active_households: 7,
      housing_units: 6,
    },
  });
  page();
  expect(await screen.findByText("23")).toBeTruthy();
  expect(screen.getByText("7")).toBeTruthy();
  expect(screen.getByText("6")).toBeTruthy();
  expect(
    screen.getByText(/one-time device position for an online property draft/),
  ).toBeTruthy();
  expect(
    screen.getByText(
      /Offline survey collection and synchronization are not enabled yet/,
    ),
  ).toBeTruthy();
  expect(api.get).toHaveBeenCalledWith("overview/");
});
test("a denied summary is visible and is never replaced with sample totals", async () => {
  vi.mocked(api.get).mockRejectedValue(new Error("Denied"));
  page();
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Database summary" })).toBeNull();
  expect(
    screen.getByRole("link", { name: /Housing map/ }).getAttribute("href"),
  ).toBe("/gis");
});
