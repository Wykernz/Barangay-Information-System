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

test("section buttons identify the visible region and preserve health authorization guidance", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: { results: [], next: null } });
  render(
    <MemoryRouter>
      <ResidentProfileDetails resident={resident} relationship="Unassigned" />
    </MemoryRouter>,
  );
  const residency = screen.getByRole("button", {
    name: "Residency Information",
  });
  fireEvent.click(residency);
  expect(residency.getAttribute("aria-pressed")).toBe("true");
  expect(
    screen
      .getByRole("button", { name: "Personal Information" })
      .getAttribute("aria-pressed"),
  ).toBe("false");
  expect(screen.getByRole("region", { name: "Residency Information" }).id).toBe(
    residency.getAttribute("aria-controls"),
  );
  expect(screen.queryByText("First name")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Family Relationships" }));
  expect(
    await screen.findByText("No family assignments are recorded."),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Health Information" }));
  expect(
    screen.getByText(/require separate health-workspace authorization/),
  ).toBeTruthy();
  expect(
    screen
      .getByRole("link", { name: "Open Health workspace" })
      .getAttribute("href"),
  ).toBe("/health");
  expect(
    vi
      .mocked(api.get)
      .mock.calls.every(([path]) =>
        ["household-memberships/", "audit/events/"].includes(String(path)),
      ),
  ).toBe(true);
});

test("family loading, failed reads, retry and empty history have explicit states", async () => {
  vi.mocked(api.get).mockImplementation(() => new Promise(() => {}));
  const view = render(
    <MemoryRouter>
      <ResidentProfileDetails resident={resident} relationship="Member" />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Family Relationships" }));
  expect(screen.getByRole("status").textContent).toContain(
    "Loading family relationships",
  );
  vi.mocked(api.get).mockRejectedValue(new Error("Unavailable"));
  view.rerender(
    <MemoryRouter>
      <ResidentProfileDetails
        resident={{ ...resident, id: "synthetic-other" }}
        relationship="Member"
      />
    </MemoryRouter>,
  );
  expect(await screen.findByRole("alert")).toBeTruthy();
  vi.mocked(api.get).mockResolvedValue({ data: { results: [], next: null } });
  fireEvent.click(screen.getByRole("button", { name: "Retry records" }));
  expect(
    await screen.findByText("No family assignments are recorded."),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Record History" }));
  expect(
    await screen.findByText(
      "No visible audit events are recorded for this profile.",
    ),
  ).toBeTruthy();
});

test("identity distinguishes archive state from record status and handles a failed photo", () => {
  const view = render(
    <MemoryRouter>
      <ResidentProfileDetails
        resident={{
          ...resident,
          _storage: "sample",
          personId: "SYN-001",
          photoUrl: "/synthetic-photo.png",
          archived: "true",
          recordStatus: "Active",
        }}
        relationship="Member"
      />
    </MemoryRouter>,
  );
  expect(screen.getByText("SYN-001", { selector: "strong" })).toBeTruthy();
  expect(screen.getByText("Archived record")).toBeTruthy();
  fireEvent.error(screen.getByRole("img", { name: /Profile photograph/ }));
  expect(screen.getByText(/No photo/)).toBeTruthy();
  view.rerender(
    <MemoryRouter>
      <ResidentProfileDetails
        resident={{ ...resident, _storage: "sample", archived: "false" }}
        relationship="Member"
      />
    </MemoryRouter>,
  );
  expect(screen.getByText("Active record")).toBeTruthy();
  expect(screen.queryByText("Archived record")).toBeNull();
});
