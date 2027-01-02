// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api } from "../../api";
import MigrationPage from "./MigrationPage";

vi.mock("../../api", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function renderPage() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MigrationPage />
    </QueryClientProvider>,
  );
}

describe("MigrationPage", () => {
  test("stages a batch, reviews a record, and promotes reconciled batch via CSRF+POST", async () => {
    const record = {
      id: "00000000-0000-4000-8000-000000000301",
      row_number: 1,
      source_row_key: "sheet-001",
      normalized_payload: {
        given_name: "Elena",
        family_name: "Santos",
        birth_date: "1992-08-15",
      },
      validation_status: "VALID",
      validation_errors: [],
      duplicate_candidates: [],
      reconciliation_status: "PENDING",
      reviewer: null,
      reviewer_username: null,
      reviewed_at: null,
      review_note: "",
      promoted_resident: null as string | null,
      promoted_resident_reference: null as string | null,
      issues: [],
    };
    const batch = {
      id: "00000000-0000-4000-8000-000000000401",
      reference: "IMP-TEST0001",
      source_label: "Synthetic Batch",
      target_domain: "RESIDENTS",
      source_checksum: "a".repeat(64),
      schema_version: "v1",
      status: "STAGED",
      total_rows: 1,
      valid_rows: 1,
      invalid_rows: 0,
      promoted_rows: 0,
      pending_review_count: 1,
      created_by: 1,
      created_by_username: "admin",
      created_at: "2027-01-02T08:00:00Z",
      promoted_by: null,
      promoted_by_username: null,
      promoted_at: null,
      records: [record],
    };

    let currentBatch = { ...batch };

    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url === "auth/csrf/") return { data: { csrfToken: "synthetic" } };
      if (url === "migration-batches/") {
        return {
          data: {
            count: 1,
            next: null,
            previous: null,
            results: [currentBatch],
          },
        };
      }
      if (url === `migration-batches/${batch.id}/`) {
        return { data: currentBatch };
      }
      throw new Error(`Unexpected GET: ${url}`);
    });

    vi.mocked(api.post).mockImplementation(async (url) => {
      if (url === "migration-batches/") {
        return { data: currentBatch };
      }
      if (
        url === `migration-batches/${batch.id}/records/${record.id}/review/`
      ) {
        currentBatch = {
          ...currentBatch,
          pending_review_count: 0,
          records: [{ ...record, reconciliation_status: "APPROVED_NEW" }],
        };
        return { data: currentBatch.records[0] };
      }
      if (url === `migration-batches/${batch.id}/promote/`) {
        currentBatch = {
          ...currentBatch,
          status: "PROMOTED",
          promoted_rows: 1,
          records: [
            {
              ...record,
              reconciliation_status: "PROMOTED",
              promoted_resident: "00000000-0000-4000-8000-000000000501",
              promoted_resident_reference: "RES-501",
            },
          ],
        };
        return {
          data: {
            batch: currentBatch,
            promoted_rows: 1,
            already_promoted: false,
          },
        };
      }
      throw new Error(`Unexpected POST: ${url}`);
    });

    renderPage();
    await screen.findByText(/IMP-TEST0001/);

    fireEvent.click(screen.getByRole("button", { name: "Inspect batch" }));
    await screen.findByText(/Row 1 \(sheet-001\): Elena Santos/);

    fireEvent.click(screen.getByRole("button", { name: "Approve as new" }));
    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(
        `migration-batches/${batch.id}/records/${record.id}/review/`,
        { decision: "APPROVED_NEW", note: "" },
      );
    });

    const promoteButton = (await screen.findByRole("button", {
      name: "Promote reconciled batch",
    })) as HTMLButtonElement;
    await waitFor(() => expect(promoteButton.disabled).toBe(false));
    fireEvent.click(promoteButton);

    await screen.findByText(/promoted \(1 resident\(s\) created\)\./);
  });
});
