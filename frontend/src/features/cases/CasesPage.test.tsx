// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../api";
import CasesPage from "./CasesPage";

vi.mock("../../api", () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
}));

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

test("shows restricted access banner and hides case actions on 403", async () => {
  vi.mocked(api.get).mockRejectedValue({
    isAxiosError: true,
    response: {
      status: 403,
      data: {
        detail: "Explicit complaint/case access is required for this resource.",
      },
    },
  });
  render(<CasesPage />);
  await screen.findByText("Restricted confidential module");
  expect(screen.queryByRole("button", { name: /register case/i })).toBeNull();
});

test("lists confidential cases and opens activity log and private evidence download link", async () => {
  const category = {
    id: "cat-1",
    name: "Synthetic Dispute",
    description: "",
    is_active: true,
    created_at: "2026-12-29T01:00:00Z",
    updated_at: "2026-12-29T01:00:00Z",
  };
  const record = {
    id: "case-1",
    reference: "CAS-ABCDE12345",
    category: "cat-1",
    category_name: "Synthetic Dispute",
    title: "Synthetic Complaint",
    incident_date: "2026-12-28",
    incident_location: "",
    summary: "Synthetic summary.",
    complainant_resident: null,
    complainant_name: "Synthetic Complainant",
    respondent_resident: null,
    respondent_name: "",
    assigned_officer: null,
    assigned_officer_username: null,
    status: "REGISTERED",
    disposition_note: "",
    created_at: "2026-12-29T01:00:00Z",
    updated_at: "2026-12-29T01:00:00Z",
  };
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === "case-categories/") return { data: { results: [category] } };
    if (url === "cases/") return { data: { results: [record] } };
    if (url === "cases/case-1/activities/") {
      return {
        data: [
          {
            id: "act-1",
            case: "case-1",
            activity_type: "REGISTERED",
            previous_status: "",
            new_status: "REGISTERED",
            note: "Case registered.",
            actor: "u-1",
            actor_username: "case_officer",
            created_at: "2026-12-29T01:00:00Z",
          },
        ],
      };
    }
    if (url === "cases/case-1/attachments/") {
      return {
        data: [
          {
            id: "att-1",
            case: "case-1",
            original_filename: "statement.pdf",
            content_type: "application/pdf",
            size_bytes: 2048,
            description: "Signed statement",
            created_at: "2026-12-29T01:05:00Z",
          },
        ],
      };
    }
    return { data: { results: [] } };
  });

  render(<CasesPage />);
  await screen.findByText("CAS-ABCDE12345");
  fireEvent.click(screen.getByRole("button", { name: /open log & evidence/i }));
  await screen.findByText(/Case registered\./);
  expect(
    screen
      .getByRole("link", { name: "Download private copy" })
      .getAttribute("href"),
  ).toBe("/api/v1/cases/case-1/attachments/att-1/download/");
});
