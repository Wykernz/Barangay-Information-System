import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  assistanceError,
  createAssistanceProgram,
  createEnrollment,
  getEnrollmentHistory,
  listAssistancePrograms,
  listEnrollments,
  listHouseholds,
  localTodayIso,
  transitionEnrollment,
  type EnrollmentStatus,
} from "./api";
import "./assistance.css";

export default function SocialAssistancePage() {
  const queryClient = useQueryClient();
  const today = localTodayIso();

  const [programCode, setProgramCode] = useState("");
  const [programName, setProgramName] = useState("");
  const [agency, setAgency] = useState("");
  const [programDesc, setProgramDesc] = useState("");

  const [selectedProgram, setSelectedProgram] = useState("");
  const [selectedHousehold, setSelectedHousehold] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [externalId, setExternalId] = useState("");
  const [verificationSource, setVerificationSource] = useState("");
  const [notes, setNotes] = useState("");

  const [statusFilter, setStatusFilter] = useState("");
  const [transitionReason, setTransitionReason] = useState("");
  const [historyEnrollmentId, setHistoryEnrollmentId] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const programs = useQuery({
    queryKey: ["assistance-programs"],
    queryFn: ({ signal }) => listAssistancePrograms(signal),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const households = useQuery({
    queryKey: ["assistance-households"],
    queryFn: ({ signal }) => listHouseholds(signal),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const enrollments = useQuery({
    queryKey: ["assistance-enrollments", statusFilter],
    queryFn: ({ signal }) =>
      listEnrollments({ status: statusFilter || undefined }, signal),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const history = useQuery({
    queryKey: ["assistance-history", historyEnrollmentId],
    queryFn: ({ signal }) => getEnrollmentHistory(historyEnrollmentId, signal),
    enabled: Boolean(historyEnrollmentId),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const createProgramMutation = useMutation({
    mutationFn: createAssistanceProgram,
    onSuccess: async (created) => {
      setErrorMessage("");
      setStatusMessage(`Program ${created.code} configured.`);
      setProgramCode("");
      setProgramName("");
      setAgency("");
      setProgramDesc("");
      await queryClient.invalidateQueries({
        queryKey: ["assistance-programs"],
      });
    },
    onError: (error) => {
      setStatusMessage("");
      setErrorMessage(assistanceError(error));
    },
  });

  const enrollMutation = useMutation({
    mutationFn: createEnrollment,
    onSuccess: async (created) => {
      setErrorMessage("");
      setStatusMessage(
        `Enrollment ${created.reference} created (pending verification).`,
      );
      setExternalId("");
      setVerificationSource("");
      setNotes("");
      await queryClient.invalidateQueries({
        queryKey: ["assistance-enrollments"],
      });
    },
    onError: (error) => {
      setStatusMessage("");
      setErrorMessage(assistanceError(error));
    },
  });

  const transitionMutation = useMutation({
    mutationFn: transitionEnrollment,
    onSuccess: async (updated) => {
      setErrorMessage("");
      setStatusMessage(
        `Enrollment ${updated.reference} transitioned to ${updated.status}.`,
      );
      setTransitionReason("");
      await queryClient.invalidateQueries({
        queryKey: ["assistance-enrollments"],
      });
      if (historyEnrollmentId === updated.id) {
        await queryClient.invalidateQueries({
          queryKey: ["assistance-history", updated.id],
        });
      }
    },
    onError: (error) => {
      setStatusMessage("");
      setErrorMessage(assistanceError(error));
    },
  });

  function handleProgramSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusMessage("");
    setErrorMessage("");
    if (!programCode.trim() || !programName.trim()) {
      setErrorMessage("Program code and name are required.");
      return;
    }
    createProgramMutation.mutate({
      code: programCode.trim(),
      name: programName.trim(),
      sponsoring_agency: agency.trim(),
      description: programDesc.trim(),
    });
  }

  function handleEnrollSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusMessage("");
    setErrorMessage("");
    if (!selectedProgram || !selectedHousehold) {
      setErrorMessage("Select both a program and a household.");
      return;
    }
    enrollMutation.mutate({
      program: selectedProgram,
      household: selectedHousehold,
      effective_from: effectiveFrom,
      external_beneficiary_id: externalId.trim(),
      verification_source: verificationSource.trim(),
      notes: notes.trim(),
    });
  }

  function handleTransition(id: string, newStatus: EnrollmentStatus) {
    setStatusMessage("");
    setErrorMessage("");
    if (
      ["SUSPENDED", "EXITED", "REJECTED"].includes(newStatus) &&
      !transitionReason.trim()
    ) {
      setErrorMessage(`Enter a transition reason before marking ${newStatus}.`);
      return;
    }
    transitionMutation.mutate({
      id,
      new_status: newStatus,
      reason: transitionReason.trim(),
    });
  }

  const activePrograms = (programs.data?.results ?? []).filter(
    (p) => p.is_active,
  );
  const activeHouseholds = (households.data?.results ?? []).filter(
    (h) => h.is_active,
  );
  const enrollmentRows = enrollments.data?.results ?? [];

  return (
    <section
      className="assistance-page"
      aria-labelledby="assistance-page-title"
    >
      <header className="assistance-header">
        <div>
          <p className="eyebrow">PROGRAMS &amp; SERVICES / SOCIAL ASSISTANCE</p>
          <h1 id="assistance-page-title">Social assistance</h1>
          <p>
            Configure verified assistance programs and manage household
            enrollment history with explicit status transitions.
          </p>
        </div>
      </header>

      <div className="assistance-banner" role="note">
        <strong>No hardcoded eligibility or inferred 4Ps counts:</strong> Only
        explicitly configured programs and staff-verified enrollments appear
        here. Real beneficiary rosters require privacy and agency authorization.
      </div>

      {statusMessage && (
        <p role="status" className="assistance-status">
          {statusMessage}
        </p>
      )}
      {errorMessage && (
        <p role="alert" className="assistance-error">
          {errorMessage}
        </p>
      )}

      <div className="assistance-grid">
        <section
          className="assistance-panel"
          aria-labelledby="configure-program-title"
        >
          <h2 id="configure-program-title">Configure program</h2>
          <form className="assistance-form" onSubmit={handleProgramSubmit}>
            <label htmlFor="assist-program-code">
              Program code
              <input
                id="assist-program-code"
                value={programCode}
                onChange={(event) => setProgramCode(event.target.value)}
                maxLength={40}
                placeholder="e.g. SYNTH-ASSIST-01"
                required
              />
            </label>
            <label htmlFor="assist-program-name">
              Program name
              <input
                id="assist-program-name"
                value={programName}
                onChange={(event) => setProgramName(event.target.value)}
                maxLength={150}
                required
              />
            </label>
            <label htmlFor="assist-program-agency">
              Sponsoring agency (optional)
              <input
                id="assist-program-agency"
                value={agency}
                onChange={(event) => setAgency(event.target.value)}
                maxLength={150}
              />
            </label>
            <label htmlFor="assist-program-desc">
              Description (optional)
              <textarea
                id="assist-program-desc"
                rows={2}
                maxLength={2000}
                value={programDesc}
                onChange={(event) => setProgramDesc(event.target.value)}
              />
            </label>
            <div className="assistance-actions">
              <button type="submit" disabled={createProgramMutation.isPending}>
                {createProgramMutation.isPending ? "Saving…" : "Create program"}
              </button>
            </div>
          </form>
        </section>

        <section
          className="assistance-panel"
          aria-labelledby="enroll-household-title"
        >
          <h2 id="enroll-household-title">Enroll household</h2>
          <form className="assistance-form" onSubmit={handleEnrollSubmit}>
            <label htmlFor="assist-enroll-program">
              Program
              <select
                id="assist-enroll-program"
                value={selectedProgram}
                onChange={(event) => setSelectedProgram(event.target.value)}
                required
              >
                <option value="">Select program…</option>
                {activePrograms.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label htmlFor="assist-enroll-household">
              Household
              <select
                id="assist-enroll-household"
                value={selectedHousehold}
                onChange={(event) => setSelectedHousehold(event.target.value)}
                required
              >
                <option value="">Select household…</option>
                {activeHouseholds.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.reference} — {h.label}
                  </option>
                ))}
              </select>
            </label>
            <label htmlFor="assist-effective-from">
              Effective from
              <input
                id="assist-effective-from"
                type="date"
                value={effectiveFrom}
                onChange={(event) => setEffectiveFrom(event.target.value)}
                required
              />
            </label>
            <label htmlFor="assist-external-id">
              Agency beneficiary ID (optional)
              <input
                id="assist-external-id"
                value={externalId}
                onChange={(event) => setExternalId(event.target.value)}
                maxLength={80}
              />
            </label>
            <label htmlFor="assist-verification-source">
              Verification source (optional)
              <input
                id="assist-verification-source"
                value={verificationSource}
                onChange={(event) => setVerificationSource(event.target.value)}
                maxLength={150}
              />
            </label>
            <label htmlFor="assist-notes">
              Notes (optional)
              <textarea
                id="assist-notes"
                rows={2}
                maxLength={2000}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </label>
            <div className="assistance-actions">
              <button type="submit" disabled={enrollMutation.isPending}>
                {enrollMutation.isPending ? "Enrolling…" : "Enroll household"}
              </button>
            </div>
          </form>
        </section>
      </div>

      <section
        className="assistance-panel"
        aria-labelledby="assistance-enrollments-title"
      >
        <div className="assistance-card-header">
          <h2 id="assistance-enrollments-title">Program enrollments</h2>
          <button
            type="button"
            onClick={() => void enrollments.refetch()}
            disabled={enrollments.isFetching}
          >
            Refresh
          </button>
        </div>

        <div className="assistance-grid">
          <div className="assistance-filter">
            <label htmlFor="assist-status-filter">
              Filter by status
              <select
                id="assist-status-filter"
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
              >
                <option value="">All statuses</option>
                <option value="PENDING_VERIFICATION">
                  Pending verification
                </option>
                <option value="ACTIVE">Active</option>
                <option value="SUSPENDED">Suspended</option>
                <option value="EXITED">Exited</option>
                <option value="REJECTED">Rejected</option>
              </select>
            </label>
          </div>
          <div className="assistance-form">
            <label htmlFor="assist-transition-reason">
              Transition reason (required for Suspend / Exit / Reject)
              <input
                id="assist-transition-reason"
                value={transitionReason}
                onChange={(event) => setTransitionReason(event.target.value)}
                maxLength={1000}
              />
            </label>
          </div>
        </div>

        {enrollments.isPending && <p role="status">Loading enrollments…</p>}
        {enrollments.isError && (
          <p role="alert" className="assistance-error">
            {assistanceError(enrollments.error)}
          </p>
        )}
        {enrollments.isSuccess && enrollmentRows.length === 0 && (
          <p className="assistance-meta">No enrollments recorded yet.</p>
        )}
        {enrollmentRows.length > 0 && (
          <ul className="assistance-list">
            {enrollmentRows.map((row) => (
              <li key={row.id} className="assistance-card">
                <div className="assistance-card-header">
                  <strong>
                    {row.reference} · {row.program_code} — {row.household_label}
                  </strong>
                  <span>{row.status}</span>
                </div>
                <p className="assistance-meta">
                  Effective {row.effective_from}
                  {row.effective_to ? ` to ${row.effective_to}` : " (open)"}
                  {row.verification_source
                    ? ` · Source: ${row.verification_source}`
                    : ""}
                </p>
                <div className="assistance-actions">
                  {(row.status === "PENDING_VERIFICATION" ||
                    row.status === "SUSPENDED") && (
                    <button
                      type="button"
                      disabled={transitionMutation.isPending}
                      onClick={() => handleTransition(row.id, "ACTIVE")}
                    >
                      Activate
                    </button>
                  )}
                  {row.status === "PENDING_VERIFICATION" && (
                    <button
                      type="button"
                      disabled={transitionMutation.isPending}
                      onClick={() => handleTransition(row.id, "REJECTED")}
                    >
                      Reject
                    </button>
                  )}
                  {row.status === "ACTIVE" && (
                    <button
                      type="button"
                      disabled={transitionMutation.isPending}
                      onClick={() => handleTransition(row.id, "SUSPENDED")}
                    >
                      Suspend
                    </button>
                  )}
                  {(row.status === "ACTIVE" || row.status === "SUSPENDED") && (
                    <button
                      type="button"
                      disabled={transitionMutation.isPending}
                      onClick={() => handleTransition(row.id, "EXITED")}
                    >
                      Exit
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setHistoryEnrollmentId(row.id)}
                  >
                    View history
                  </button>
                </div>
                {historyEnrollmentId === row.id && (
                  <div className="assistance-card">
                    <p className="assistance-meta">
                      <strong>Status history</strong>
                    </p>
                    {history.isPending && <p role="status">Loading history…</p>}
                    {history.data?.map((entry) => (
                      <p key={entry.id} className="assistance-meta">
                        {entry.previous_status || "NEW"} → {entry.new_status}
                        {entry.reason ? ` · ${entry.reason}` : ""}
                      </p>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
