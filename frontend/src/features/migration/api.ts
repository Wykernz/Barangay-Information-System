import axios from "axios";
import { api } from "../../api";
import {
  formatRateLimitMessage,
  getRateLimitWaitSeconds,
} from "../../rateLimit";

export type DataQualityIssue = {
  id: string;
  rule_code: string;
  severity: "ERROR" | "WARNING";
  message: string;
  status: "OPEN" | "RESOLVED" | "DISMISSED";
  reviewer: number | null;
  reviewer_username: string | null;
  resolved_at: string | null;
  created_at: string;
};

export type DuplicateCandidate = {
  id: string;
  reference: string;
  given_name: string;
  family_name: string;
  birth_date: string | null;
};

export type StagingRecord = {
  id: string;
  row_number: number;
  source_row_key: string;
  normalized_payload: Record<string, unknown>;
  validation_status: "VALID" | "INVALID";
  validation_errors: { rule_code: string; message: string }[];
  duplicate_candidates: DuplicateCandidate[];
  reconciliation_status:
    "PENDING" | "APPROVED_NEW" | "SKIPPED_DUPLICATE" | "REJECTED" | "PROMOTED";
  reviewer: number | null;
  reviewer_username: string | null;
  reviewed_at: string | null;
  review_note: string;
  promoted_resident: string | null;
  promoted_resident_reference: string | null;
  issues: DataQualityIssue[];
};

export type ImportBatchSummary = {
  id: string;
  reference: string;
  source_label: string;
  target_domain: string;
  source_checksum: string;
  schema_version: string;
  status: "STAGED" | "PROMOTED" | "REJECTED";
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  promoted_rows: number;
  pending_review_count: number;
  created_by: number | null;
  created_by_username: string | null;
  created_at: string;
  promoted_by: number | null;
  promoted_by_username: string | null;
  promoted_at: string | null;
};

export type ImportBatchDetail = ImportBatchSummary & {
  records: StagingRecord[];
};

export type PromoteBatchResult = {
  batch: ImportBatchDetail;
  promoted_rows: number;
  already_promoted: boolean;
};

export type Page<T> = {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
};

export async function listImportBatches(
  signal?: AbortSignal,
): Promise<Page<ImportBatchSummary>> {
  return (
    await api.get<Page<ImportBatchSummary>>("migration-batches/", { signal })
  ).data;
}

export async function getImportBatch(
  batchId: string,
  signal?: AbortSignal,
): Promise<ImportBatchDetail> {
  return (
    await api.get<ImportBatchDetail>(
      `migration-batches/${encodeURIComponent(batchId)}/`,
      { signal },
    )
  ).data;
}

export async function stageImportBatch(input: {
  source_label: string;
  rows: Record<string, unknown>[];
}): Promise<ImportBatchDetail> {
  await api.get("auth/csrf/");
  return (
    await api.post<ImportBatchDetail>("migration-batches/", {
      source_label: input.source_label,
      schema_version: "v1",
      rows: input.rows,
    })
  ).data;
}

export async function reviewStagingRecord(input: {
  batchId: string;
  recordId: string;
  decision: "APPROVED_NEW" | "SKIPPED_DUPLICATE" | "REJECTED";
  note?: string;
}): Promise<StagingRecord> {
  await api.get("auth/csrf/");
  return (
    await api.post<StagingRecord>(
      `migration-batches/${encodeURIComponent(input.batchId)}/records/${encodeURIComponent(input.recordId)}/review/`,
      { decision: input.decision, note: input.note ?? "" },
    )
  ).data;
}

export async function promoteImportBatch(
  batchId: string,
): Promise<PromoteBatchResult> {
  await api.get("auth/csrf/");
  return (
    await api.post<PromoteBatchResult>(
      `migration-batches/${encodeURIComponent(batchId)}/promote/`,
      {},
    )
  ).data;
}

export function migrationError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    if (status === 401)
      return "Your session expired. Sign in again to manage migration batches.";
    if (status === 403)
      return "Your account is not permitted to perform this data migration action.";
    if (status === 429)
      return formatRateLimitMessage(getRateLimitWaitSeconds(error), "registry");
    const data = error.response?.data as { detail?: string } | undefined;
    if (status === 409 && data?.detail) return data.detail;
    if (status === 400 && data?.detail) return data.detail;
    if (status === 400)
      return "Check the source label and JSON row format, then try again.";
  }
  return "The migration staging service is unavailable. Please retry.";
}
