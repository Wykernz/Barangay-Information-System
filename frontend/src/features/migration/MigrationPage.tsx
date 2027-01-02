import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getImportBatch,
  listImportBatches,
  migrationError,
  promoteImportBatch,
  reviewStagingRecord,
  stageImportBatch,
} from "./api";
import "./migration.css";

const SAMPLE_ROWS = JSON.stringify(
  [
    {
      source_row_key: "sheet-001",
      given_name: "Synthetic",
      family_name: "Sample",
      birth_date: "1995-04-12",
      sex: "Not recorded",
    },
  ],
  null,
  2,
);

export default function MigrationPage() {
  const queryClient = useQueryClient();
  const [selectedBatchId, setSelectedBatchId] = useState<string>("");
  const [sourceLabel, setSourceLabel] = useState("");
  const [rowsJson, setRowsJson] = useState(SAMPLE_ROWS);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const batches = useQuery({
    queryKey: ["migration-batches"],
    queryFn: ({ signal }) => listImportBatches(signal),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const detail = useQuery({
    queryKey: ["migration-batch", selectedBatchId],
    queryFn: ({ signal }) => getImportBatch(selectedBatchId, signal),
    enabled: Boolean(selectedBatchId),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const stageMutation = useMutation({
    mutationFn: stageImportBatch,
    onSuccess: async (created) => {
      setErrorMessage("");
      setStatusMessage(
        `Batch ${created.reference} staged (${created.valid_rows} valid, ${created.invalid_rows} invalid).`,
      );
      setSourceLabel("");
      setSelectedBatchId(created.id);
      await queryClient.invalidateQueries({ queryKey: ["migration-batches"] });
    },
    onError: (error) => {
      setStatusMessage("");
      setErrorMessage(migrationError(error));
    },
  });

  const reviewMutation = useMutation({
    mutationFn: reviewStagingRecord,
    onSuccess: async () => {
      setErrorMessage("");
      setStatusMessage("Staging record decision saved.");
      await queryClient.invalidateQueries({
        queryKey: ["migration-batch", selectedBatchId],
      });
      await queryClient.invalidateQueries({ queryKey: ["migration-batches"] });
    },
    onError: (error) => {
      setStatusMessage("");
      setErrorMessage(migrationError(error));
    },
  });

  const promoteMutation = useMutation({
    mutationFn: promoteImportBatch,
    onSuccess: async (result) => {
      setErrorMessage("");
      setStatusMessage(
        result.already_promoted
          ? `Batch ${result.batch.reference} was already promoted (0 duplicates created).`
          : `Batch ${result.batch.reference} promoted (${result.promoted_rows} resident(s) created).`,
      );
      await queryClient.invalidateQueries({
        queryKey: ["migration-batch", selectedBatchId],
      });
      await queryClient.invalidateQueries({ queryKey: ["migration-batches"] });
    },
    onError: (error) => {
      setStatusMessage("");
      setErrorMessage(migrationError(error));
    },
  });

  function handleStageSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusMessage("");
    setErrorMessage("");
    if (!sourceLabel.trim()) {
      setErrorMessage("Enter a source label for this staging batch.");
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rowsJson);
    } catch {
      setErrorMessage("Rows must be a valid JSON array of objects.");
      return;
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
      setErrorMessage("Provide a non-empty JSON array of resident rows.");
      return;
    }
    stageMutation.mutate({
      source_label: sourceLabel.trim(),
      rows: parsed as Record<string, unknown>[],
    });
  }

  const batchRows = batches.data?.results ?? [];
  const selected = detail.data;

  return (
    <section className="migration-page" aria-labelledby="migration-page-title">
      <header className="migration-header">
        <div>
          <p className="eyebrow">ADMINISTRATION / MIGRATION</p>
          <h1 id="migration-page-title">Data migration staging</h1>
          <p>
            Stage mixed-source rows separately, review validation and duplicate
            warnings, and promote reconciled batches transactionally.
          </p>
        </div>
      </header>

      <div className="migration-banner" role="note">
        <strong>Synthetic rehearsal only:</strong> Use synthetic records during
        staging review. Production resident imports require separate privacy,
        retention, and cutover authorization. No duplicate is merged
        automatically.
      </div>

      {statusMessage && (
        <p role="status" className="migration-status">
          {statusMessage}
        </p>
      )}
      {errorMessage && (
        <p role="alert" className="migration-error">
          {errorMessage}
        </p>
      )}

      <div className="migration-grid">
        <section
          className="migration-panel"
          aria-labelledby="stage-batch-title"
        >
          <h2 id="stage-batch-title">Stage resident batch</h2>
          <form className="migration-form" onSubmit={handleStageSubmit}>
            <label htmlFor="migration-source-label">
              Source label
              <input
                id="migration-source-label"
                value={sourceLabel}
                onChange={(event) => setSourceLabel(event.target.value)}
                maxLength={200}
                placeholder="e.g. Synthetic Legacy Sheet A"
                disabled={stageMutation.isPending}
              />
            </label>
            <label htmlFor="migration-rows-json">
              Staged rows (JSON array, max 500)
              <textarea
                id="migration-rows-json"
                rows={9}
                value={rowsJson}
                onChange={(event) => setRowsJson(event.target.value)}
                disabled={stageMutation.isPending}
              />
            </label>
            <div className="migration-actions">
              <button type="submit" disabled={stageMutation.isPending}>
                {stageMutation.isPending ? "Staging…" : "Stage batch"}
              </button>
            </div>
          </form>
        </section>

        <section
          className="migration-panel"
          aria-labelledby="staged-batches-title"
        >
          <div className="migration-card-header">
            <h2 id="staged-batches-title">Import batches</h2>
            <button
              type="button"
              onClick={() => void batches.refetch()}
              disabled={batches.isFetching}
            >
              Refresh
            </button>
          </div>
          {batches.isPending && <p role="status">Loading import batches…</p>}
          {batches.isError && (
            <p role="alert" className="migration-error">
              {migrationError(batches.error)}
            </p>
          )}
          {batches.isSuccess && batchRows.length === 0 && (
            <p className="migration-meta">No import batches staged yet.</p>
          )}
          {batchRows.length > 0 && (
            <ul className="migration-batch-list">
              {batchRows.map((batch) => (
                <li
                  key={batch.id}
                  className={`migration-card${selectedBatchId === batch.id ? " is-selected" : ""}`}
                >
                  <div className="migration-card-header">
                    <strong>
                      {batch.reference} · {batch.source_label}
                    </strong>
                    <span>{batch.status}</span>
                  </div>
                  <p className="migration-meta">
                    Total: {batch.total_rows} · Valid: {batch.valid_rows} ·
                    Invalid: {batch.invalid_rows} · Pending review:{" "}
                    {batch.pending_review_count} · Promoted:{" "}
                    {batch.promoted_rows}
                  </p>
                  <div className="migration-actions">
                    <button
                      type="button"
                      onClick={() => setSelectedBatchId(batch.id)}
                    >
                      {selectedBatchId === batch.id
                        ? "Viewing"
                        : "Inspect batch"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {selectedBatchId && (
        <section
          className="migration-panel"
          aria-labelledby="batch-detail-title"
        >
          <div className="migration-card-header">
            <div>
              <h2 id="batch-detail-title">
                {selected
                  ? `${selected.reference} — ${selected.source_label}`
                  : "Batch detail"}
              </h2>
              {selected && (
                <p className="migration-meta">
                  Checksum: {selected.source_checksum.slice(0, 16)}… · Status:{" "}
                  {selected.status} · Pending review:{" "}
                  {selected.pending_review_count}
                </p>
              )}
            </div>
            {selected && (
              <button
                type="button"
                disabled={
                  selected.status !== "STAGED" ||
                  selected.pending_review_count > 0 ||
                  promoteMutation.isPending
                }
                onClick={() => promoteMutation.mutate(selected.id)}
              >
                {promoteMutation.isPending
                  ? "Promoting…"
                  : "Promote reconciled batch"}
              </button>
            )}
          </div>

          {detail.isPending && <p role="status">Loading staged records…</p>}
          {detail.isError && (
            <p role="alert" className="migration-error">
              {migrationError(detail.error)}
            </p>
          )}
          {selected && (
            <ul className="migration-record-list">
              {selected.records.map((record) => {
                const given = String(
                  record.normalized_payload.given_name ?? "",
                );
                const family = String(
                  record.normalized_payload.family_name ?? "",
                );
                const birth = String(
                  record.normalized_payload.birth_date ?? "Missing",
                );
                const canReview = selected.status === "STAGED";
                return (
                  <li key={record.id} className="migration-card">
                    <div className="migration-card-header">
                      <strong>
                        Row {record.row_number} ({record.source_row_key}):{" "}
                        {given} {family}
                      </strong>
                      <span>
                        {record.validation_status} ·{" "}
                        {record.reconciliation_status}
                      </span>
                    </div>
                    <p className="migration-meta">
                      Birthdate: {birth}
                      {record.promoted_resident_reference
                        ? ` · Promoted as ${record.promoted_resident_reference}`
                        : ""}
                    </p>
                    {record.issues.length > 0 && (
                      <ul className="migration-issues">
                        {record.issues.map((issue) => (
                          <li key={issue.id}>
                            <strong>{issue.severity}</strong> ({issue.rule_code}
                            ): {issue.message}
                          </li>
                        ))}
                      </ul>
                    )}
                    {record.duplicate_candidates.length > 0 && (
                      <p className="migration-meta">
                        Duplicate candidate(s):{" "}
                        {record.duplicate_candidates
                          .map(
                            (candidate) =>
                              `${candidate.reference} (${candidate.given_name} ${candidate.family_name})`,
                          )
                          .join(", ")}
                      </p>
                    )}
                    {canReview && (
                      <div className="migration-actions">
                        <button
                          type="button"
                          disabled={
                            record.validation_status !== "VALID" ||
                            reviewMutation.isPending
                          }
                          onClick={() =>
                            reviewMutation.mutate({
                              batchId: selected.id,
                              recordId: record.id,
                              decision: "APPROVED_NEW",
                            })
                          }
                        >
                          Approve as new
                        </button>
                        <button
                          type="button"
                          disabled={reviewMutation.isPending}
                          onClick={() =>
                            reviewMutation.mutate({
                              batchId: selected.id,
                              recordId: record.id,
                              decision: "SKIPPED_DUPLICATE",
                            })
                          }
                        >
                          Skip duplicate
                        </button>
                        <button
                          type="button"
                          disabled={reviewMutation.isPending}
                          onClick={() =>
                            reviewMutation.mutate({
                              batchId: selected.id,
                              recordId: record.id,
                              decision: "REJECTED",
                            })
                          }
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </section>
  );
}
