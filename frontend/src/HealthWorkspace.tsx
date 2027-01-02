import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import {
  calculateAgeYears,
  createHealthAssessment,
  formatSubjectName,
  getHealthWorkspace,
  healthError,
  listHealthAssessments,
  localTodayIso,
  searchHealthSubjects,
  type HealthSubject,
} from "./features/health/api";
import "./features/health/health.css";

const MAX_NOTE_LENGTH = 2000;

export default function HealthWorkspace() {
  const queryClient = useQueryClient();
  const today = localTodayIso();

  const workspace = useQuery({
    queryKey: ["health-workspace"],
    queryFn: ({ signal }) => getHealthWorkspace(signal),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchError, setSearchError] = useState("");
  const [selectedSubject, setSelectedSubject] = useState<HealthSubject | null>(
    null,
  );

  const [assessmentDate, setAssessmentDate] = useState(today);
  const [pregnancyNotes, setPregnancyNotes] = useState("");
  const [familyPlanningNotes, setFamilyPlanningNotes] = useState("");
  const [tbScreeningNotes, setTbScreeningNotes] = useState("");
  const [otherHealthNotes, setOtherHealthNotes] = useState("");
  const [formStatus, setFormStatus] = useState("");
  const [formError, setFormError] = useState("");

  const [dateFilter, setDateFilter] = useState("");

  const subjects = useQuery({
    queryKey: ["health-subjects", searchQuery],
    queryFn: ({ signal }) => searchHealthSubjects(searchQuery, signal),
    enabled: workspace.isSuccess && searchQuery.length >= 2,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const assessments = useQuery({
    queryKey: ["health-assessments", selectedSubject?.id ?? "", dateFilter],
    queryFn: ({ signal }) =>
      listHealthAssessments(
        {
          person: selectedSubject?.id || undefined,
          assessment_date: dateFilter || undefined,
        },
        signal,
      ),
    enabled: workspace.isSuccess,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const createMutation = useMutation({
    mutationFn: createHealthAssessment,
    onSuccess: async () => {
      setPregnancyNotes("");
      setFamilyPlanningNotes("");
      setTbScreeningNotes("");
      setOtherHealthNotes("");
      setFormError("");
      setFormStatus(
        "Health assessment recorded. Existing assessments remain append-only.",
      );
      await queryClient.invalidateQueries({ queryKey: ["health-assessments"] });
    },
    onError: (error) => {
      setFormStatus("");
      setFormError(healthError(error));
    },
  });

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = searchInput.trim();
    if (trimmed.length < 2) {
      setSearchError("Enter at least 2 characters to search residents.");
      return;
    }
    setSearchError("");
    setSearchQuery(trimmed);
  }

  function handleClearSearch() {
    setSearchInput("");
    setSearchQuery("");
    setSearchError("");
    setSelectedSubject(null);
    setFormStatus("");
    setFormError("");
  }

  function handleAssessmentSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormStatus("");
    setFormError("");
    if (!selectedSubject) {
      setFormError("Search and select a resident before recording notes.");
      return;
    }
    if (!assessmentDate) {
      setFormError("Select an assessment date.");
      return;
    }
    if (assessmentDate > today) {
      setFormError("Assessment date cannot be in the future.");
      return;
    }
    createMutation.mutate({
      person: selectedSubject.id,
      assessment_date: assessmentDate,
      pregnancy_notes: pregnancyNotes.trim(),
      family_planning_notes: familyPlanningNotes.trim(),
      tb_screening_notes: tbScreeningNotes.trim(),
      other_health_notes: otherHealthNotes.trim(),
    });
  }

  if (workspace.isPending) {
    return <p role="status">Checking health access...</p>;
  }

  if (workspace.isError) {
    const denied =
      axios.isAxiosError(workspace.error) &&
      workspace.error.response?.status === 403;
    return (
      <section className="health-page">
        <header className="health-header">
          <div>
            <h1>Health profiling</h1>
          </div>
        </header>
        <p role="alert" className="health-error">
          {denied
            ? "This account has not been assigned health access. Contact your administrator."
            : "The health service is unavailable. Please retry."}
        </p>
        {!denied && (
          <div className="health-actions">
            <button type="button" onClick={() => void workspace.refetch()}>
              Retry
            </button>
          </div>
        )}
      </section>
    );
  }

  const subjectRows = subjects.data?.results ?? [];
  const assessmentRows = assessments.data?.results ?? [];

  return (
    <section className="health-page" aria-labelledby="health-page-title">
      <header className="health-header">
        <div>
          <p className="eyebrow">PROGRAMS &amp; SERVICES / HEALTH</p>
          <h1 id="health-page-title">Health profiling</h1>
          <p>
            Explicitly restricted, append-only health assessment records. Your
            health-section access is confirmed.
          </p>
        </div>
      </header>

      <div className="health-restricted-banner" role="note">
        <strong>Confidential &amp; append-only:</strong> Subject lookup exposes
        only minimal identification fields. Recorded assessments cannot be
        edited or deleted. Health records are never stored offline.
      </div>

      <div className="health-grid">
        <section
          className="health-panel"
          aria-labelledby="health-subject-search-title"
        >
          <div>
            <h2 id="health-subject-search-title">Find resident</h2>
            <p className="health-panel-subtitle">
              Search active residents by reference ID or name (minimum 2
              characters).
            </p>
          </div>

          <form className="health-search-form" onSubmit={handleSearchSubmit}>
            <label htmlFor="health-subject-query">
              Name or resident reference
              <input
                id="health-subject-query"
                type="search"
                value={searchInput}
                maxLength={100}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="e.g. Reyes or RES-..."
              />
            </label>
            <button type="submit" disabled={subjects.isFetching}>
              {subjects.isFetching ? "Searching…" : "Search"}
            </button>
            {(searchInput || searchQuery || selectedSubject) && (
              <button type="button" onClick={handleClearSearch}>
                Clear
              </button>
            )}
          </form>

          {searchError && (
            <p role="alert" className="health-error">
              {searchError}
            </p>
          )}
          {subjects.isError && (
            <div role="alert" className="health-error">
              <p>{healthError(subjects.error)}</p>
              <button type="button" onClick={() => void subjects.refetch()}>
                Retry search
              </button>
            </div>
          )}

          {subjects.isSuccess && subjectRows.length === 0 && (
            <p className="health-panel-subtitle">
              No active residents matched &ldquo;{searchQuery}&rdquo;.
            </p>
          )}

          {subjects.data?.truncated && (
            <p role="status" className="health-status">
              Showing the first {subjectRows.length} matches. Refine your search
              to narrow the list.
            </p>
          )}

          {subjectRows.length > 0 && (
            <ul className="health-subject-list">
              {subjectRows.map((subject) => {
                const selected = selectedSubject?.id === subject.id;
                const name = formatSubjectName(subject);
                const age = calculateAgeYears(subject.birth_date);
                return (
                  <li
                    key={subject.id}
                    className={`health-subject-card${selected ? " is-selected" : ""}`}
                  >
                    <div className="health-subject-meta">
                      <strong>{name || subject.reference}</strong>
                      <span>
                        {subject.reference} · Sex:{" "}
                        {subject.sex || "Not recorded"}
                      </span>
                      <span>
                        Birthdate: {subject.birth_date ?? "Not recorded"} · Age:{" "}
                        {age}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSubject(subject);
                        setFormStatus("");
                        setFormError("");
                      }}
                      aria-pressed={selected}
                    >
                      {selected ? "Selected" : "Select"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section
          className="health-panel"
          aria-labelledby="health-capture-title"
        >
          <div>
            <h2 id="health-capture-title">Record dated assessment</h2>
            <p className="health-panel-subtitle">
              Blank fields remain not recorded. No diagnosis or eligibility is
              inferred.
            </p>
          </div>

          {selectedSubject ? (
            <div className="health-selected-subject">
              <strong>{formatSubjectName(selectedSubject)}</strong>
              <p className="health-panel-subtitle">
                Reference: {selectedSubject.reference} · Age:{" "}
                {calculateAgeYears(selectedSubject.birth_date)}
              </p>
            </div>
          ) : (
            <p className="health-panel-subtitle">
              Search and select a resident to enable assessment entry.
            </p>
          )}

          <form className="health-form" onSubmit={handleAssessmentSubmit}>
            <div className="health-field">
              <label htmlFor="health-assessment-date">Assessment date</label>
              <input
                id="health-assessment-date"
                type="date"
                required
                max={today}
                value={assessmentDate}
                onChange={(event) => setAssessmentDate(event.target.value)}
                disabled={createMutation.isPending}
              />
            </div>

            <div className="health-field">
              <div className="health-field-header">
                <label htmlFor="health-pregnancy-notes">Pregnancy notes</label>
                <span className="health-char-count">
                  {pregnancyNotes.length} / {MAX_NOTE_LENGTH}
                </span>
              </div>
              <textarea
                id="health-pregnancy-notes"
                rows={2}
                maxLength={MAX_NOTE_LENGTH}
                value={pregnancyNotes}
                onChange={(event) => setPregnancyNotes(event.target.value)}
                disabled={createMutation.isPending}
                placeholder="Optional. Leave blank if not recorded."
              />
            </div>

            <div className="health-field">
              <div className="health-field-header">
                <label htmlFor="health-family-planning-notes">
                  Family planning notes
                </label>
                <span className="health-char-count">
                  {familyPlanningNotes.length} / {MAX_NOTE_LENGTH}
                </span>
              </div>
              <textarea
                id="health-family-planning-notes"
                rows={2}
                maxLength={MAX_NOTE_LENGTH}
                value={familyPlanningNotes}
                onChange={(event) => setFamilyPlanningNotes(event.target.value)}
                disabled={createMutation.isPending}
                placeholder="Optional. Leave blank if not recorded."
              />
            </div>

            <div className="health-field">
              <div className="health-field-header">
                <label htmlFor="health-tb-screening-notes">
                  TB screening notes
                </label>
                <span className="health-char-count">
                  {tbScreeningNotes.length} / {MAX_NOTE_LENGTH}
                </span>
              </div>
              <textarea
                id="health-tb-screening-notes"
                rows={2}
                maxLength={MAX_NOTE_LENGTH}
                value={tbScreeningNotes}
                onChange={(event) => setTbScreeningNotes(event.target.value)}
                disabled={createMutation.isPending}
                placeholder="Optional. Leave blank if not recorded."
              />
            </div>

            <div className="health-field">
              <div className="health-field-header">
                <label htmlFor="health-other-notes">Other health notes</label>
                <span className="health-char-count">
                  {otherHealthNotes.length} / {MAX_NOTE_LENGTH}
                </span>
              </div>
              <textarea
                id="health-other-notes"
                rows={2}
                maxLength={MAX_NOTE_LENGTH}
                value={otherHealthNotes}
                onChange={(event) => setOtherHealthNotes(event.target.value)}
                disabled={createMutation.isPending}
                placeholder="Optional. Leave blank if not recorded."
              />
            </div>

            {formError && (
              <p role="alert" className="health-error">
                {formError}
              </p>
            )}
            {formStatus && (
              <p role="status" className="health-status">
                {formStatus}
              </p>
            )}

            <div className="health-actions">
              <button
                type="submit"
                disabled={!selectedSubject || createMutation.isPending}
              >
                {createMutation.isPending ? "Saving…" : "Record assessment"}
              </button>
            </div>
          </form>
        </section>
      </div>

      <section className="health-panel" aria-labelledby="health-history-title">
        <div className="health-header">
          <div>
            <h2 id="health-history-title">Assessment history</h2>
            <p className="health-panel-subtitle">
              {selectedSubject
                ? `Filtered to ${formatSubjectName(selectedSubject)} (${selectedSubject.reference}).`
                : "Showing recent accessible assessments."}
            </p>
          </div>
          <div className="health-filter-row">
            <label htmlFor="health-date-filter">
              Filter by date
              <input
                id="health-date-filter"
                type="date"
                value={dateFilter}
                onChange={(event) => setDateFilter(event.target.value)}
              />
            </label>
            {(dateFilter || selectedSubject) && (
              <button
                type="button"
                onClick={() => {
                  setDateFilter("");
                  setSelectedSubject(null);
                }}
              >
                Clear filters
              </button>
            )}
            <button
              type="button"
              disabled={assessments.isFetching}
              onClick={() => void assessments.refetch()}
            >
              Refresh
            </button>
          </div>
        </div>

        {assessments.isPending && (
          <p role="status">Loading assessment history...</p>
        )}
        {assessments.isError && (
          <div role="alert" className="health-error">
            <p>{healthError(assessments.error)}</p>
            <button type="button" onClick={() => void assessments.refetch()}>
              Retry
            </button>
          </div>
        )}
        {assessments.isSuccess && assessmentRows.length === 0 && (
          <p className="health-panel-subtitle">
            No health assessments recorded for the current filter.
          </p>
        )}
        {assessmentRows.length > 0 && (
          <ul className="health-history-list">
            {assessmentRows.map((record) => (
              <li key={record.id} className="health-assessment-card">
                <div className="health-assessment-header">
                  <div>
                    <strong>
                      {record.person_name || record.person_reference}
                    </strong>{" "}
                    <span className="health-assessment-meta">
                      ({record.person_reference})
                    </span>
                  </div>
                  <span className="health-assessment-meta">
                    Date: {record.assessment_date}
                  </span>
                </div>
                <p className="health-assessment-meta">
                  Recorded by {record.created_by_username ?? "unknown"} ·{" "}
                  {new Date(record.created_at).toLocaleString()}
                </p>
                <details>
                  <summary>View recorded notes</summary>
                  <dl className="health-note-grid">
                    <div className="health-note-item">
                      <dt>Pregnancy notes</dt>
                      <dd>{record.pregnancy_notes || "Not recorded"}</dd>
                    </div>
                    <div className="health-note-item">
                      <dt>Family planning notes</dt>
                      <dd>{record.family_planning_notes || "Not recorded"}</dd>
                    </div>
                    <div className="health-note-item">
                      <dt>TB screening notes</dt>
                      <dd>{record.tb_screening_notes || "Not recorded"}</dd>
                    </div>
                    <div className="health-note-item">
                      <dt>Other health notes</dt>
                      <dd>{record.other_health_notes || "Not recorded"}</dd>
                    </div>
                  </dl>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
