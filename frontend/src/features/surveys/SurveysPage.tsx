import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createSurveyObservation,
  listHouseholds,
  listSurveyObservations,
  localTodayIso,
  surveyError,
  verifySurveyObservation,
} from "./api";
import "./surveys.css";

export default function SurveysPage() {
  const queryClient = useQueryClient();
  const today = localTodayIso();

  const [household, setHousehold] = useState("");
  const [observedOn, setObservedOn] = useState(today);
  const [sourceMethod, setSourceMethod] = useState("FIELD_VISIT");
  const [waterSource, setWaterSource] = useState("");
  const [sanitationType, setSanitationType] = useState("");
  const [electricityAccess, setElectricityAccess] = useState("");
  const [wasteManagement, setWasteManagement] = useState("");
  const [notes, setNotes] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const households = useQuery({
    queryKey: ["survey-households"],
    queryFn: ({ signal }) => listHouseholds(signal),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const observations = useQuery({
    queryKey: ["survey-observations", statusFilter],
    queryFn: ({ signal }) =>
      listSurveyObservations(
        { verification_status: statusFilter || undefined },
        signal,
      ),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const createMutation = useMutation({
    mutationFn: createSurveyObservation,
    onSuccess: async (created) => {
      setErrorMessage("");
      setStatusMessage(
        `Observation ${created.reference} recorded as unverified.`,
      );
      setWaterSource("");
      setSanitationType("");
      setElectricityAccess("");
      setWasteManagement("");
      setNotes("");
      await queryClient.invalidateQueries({
        queryKey: ["survey-observations"],
      });
    },
    onError: (error) => {
      setStatusMessage("");
      setErrorMessage(surveyError(error));
    },
  });

  const verifyMutation = useMutation({
    mutationFn: verifySurveyObservation,
    onSuccess: async (updated) => {
      setErrorMessage("");
      setStatusMessage(
        `Observation ${updated.reference} marked ${updated.verification_status}.`,
      );
      await queryClient.invalidateQueries({
        queryKey: ["survey-observations"],
      });
    },
    onError: (error) => {
      setStatusMessage("");
      setErrorMessage(surveyError(error));
    },
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusMessage("");
    setErrorMessage("");
    if (!household) {
      setErrorMessage("Select a household before recording an observation.");
      return;
    }
    if (!observedOn || observedOn > today) {
      setErrorMessage("Select a valid observation date not in the future.");
      return;
    }
    createMutation.mutate({
      household,
      observed_on: observedOn,
      source_method: sourceMethod,
      water_source: waterSource,
      sanitation_type: sanitationType,
      electricity_access: electricityAccess,
      waste_management: wasteManagement,
      notes: notes.trim(),
    });
  }

  const householdRows = (households.data?.results ?? []).filter(
    (row) => row.is_active,
  );
  const observationRows = observations.data?.results ?? [];

  return (
    <section className="surveys-page" aria-labelledby="surveys-page-title">
      <header className="surveys-header">
        <div>
          <p className="eyebrow">COMMUNITY RECORDS / SURVEYS</p>
          <h1 id="surveys-page-title">Surveys &amp; utilities</h1>
          <p>
            Record dated household utility observations with source provenance
            and separate verification.
          </p>
        </div>
      </header>

      <div className="surveys-banner" role="note">
        <strong>Synthetic-only &amp; append-only:</strong> Leave unknown utility
        fields blank (Not recorded). Verification never overwrites recorded
        observation answers. Controlled vocabularies remain pending final
        stakeholder approval.
      </div>

      {statusMessage && (
        <p role="status" className="surveys-status">
          {statusMessage}
        </p>
      )}
      {errorMessage && (
        <p role="alert" className="surveys-error">
          {errorMessage}
        </p>
      )}

      <div className="surveys-grid">
        <section
          className="surveys-panel"
          aria-labelledby="record-survey-title"
        >
          <h2 id="record-survey-title">Record dated observation</h2>
          <form className="surveys-form" onSubmit={handleSubmit}>
            <label htmlFor="survey-household">
              Household
              <select
                id="survey-household"
                value={household}
                onChange={(event) => setHousehold(event.target.value)}
                required
              >
                <option value="">Select household…</option>
                {householdRows.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.reference} — {row.label}
                  </option>
                ))}
              </select>
            </label>

            <label htmlFor="survey-date">
              Observation date
              <input
                id="survey-date"
                type="date"
                max={today}
                value={observedOn}
                onChange={(event) => setObservedOn(event.target.value)}
                required
              />
            </label>

            <label htmlFor="survey-source">
              Collection method
              <select
                id="survey-source"
                value={sourceMethod}
                onChange={(event) => setSourceMethod(event.target.value)}
              >
                <option value="FIELD_VISIT">Field visit</option>
                <option value="OFFICE_INTERVIEW">Office interview</option>
                <option value="DOCUMENT_REVIEW">Document review</option>
                <option value="OTHER">Other</option>
              </select>
            </label>

            <label htmlFor="survey-water">
              Water source
              <select
                id="survey-water"
                value={waterSource}
                onChange={(event) => setWaterSource(event.target.value)}
              >
                <option value="">Not recorded</option>
                <option value="LEVEL_I">Level I</option>
                <option value="LEVEL_II">Level II</option>
                <option value="LEVEL_III">Level III</option>
              </select>
            </label>

            <label htmlFor="survey-sanitation">
              Sanitation type
              <select
                id="survey-sanitation"
                value={sanitationType}
                onChange={(event) => setSanitationType(event.target.value)}
              >
                <option value="">Not recorded</option>
                <option value="FLUSH_SEPTIC">
                  Flush-type toilet with septic tank
                </option>
                <option value="CLOSED_PIT">Closed pit</option>
                <option value="OPEN_PIT">Open pit</option>
                <option value="OTHER">Other</option>
                <option value="NONE">None</option>
              </select>
            </label>

            <label htmlFor="survey-electricity">
              Electricity access
              <select
                id="survey-electricity"
                value={electricityAccess}
                onChange={(event) => setElectricityAccess(event.target.value)}
              >
                <option value="">Not recorded</option>
                <option value="GRID">Grid connection</option>
                <option value="OFF_GRID">Off-grid / solar / generator</option>
                <option value="NONE">None</option>
              </select>
            </label>

            <label htmlFor="survey-waste">
              Waste management
              <select
                id="survey-waste"
                value={wasteManagement}
                onChange={(event) => setWasteManagement(event.target.value)}
              >
                <option value="">Not recorded</option>
                <option value="COLLECTED">Collected</option>
                <option value="COMPOSTED">Composted</option>
                <option value="SEGREGATED">Segregated</option>
                <option value="OTHER">Other</option>
                <option value="NONE">None</option>
              </select>
            </label>

            <label htmlFor="survey-notes">
              Notes (optional)
              <textarea
                id="survey-notes"
                rows={2}
                maxLength={2000}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </label>

            <div className="surveys-actions">
              <button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? "Saving…" : "Record observation"}
              </button>
            </div>
          </form>
        </section>

        <section
          className="surveys-panel"
          aria-labelledby="survey-history-title"
        >
          <div className="surveys-card-header">
            <h2 id="survey-history-title">Observation history</h2>
            <button
              type="button"
              onClick={() => void observations.refetch()}
              disabled={observations.isFetching}
            >
              Refresh
            </button>
          </div>
          <div className="surveys-filter">
            <label htmlFor="survey-status-filter">
              Verification status
              <select
                id="survey-status-filter"
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
              >
                <option value="">All statuses</option>
                <option value="UNVERIFIED">Unverified</option>
                <option value="VERIFIED">Verified</option>
                <option value="NEEDS_REVIEW">Needs review</option>
              </select>
            </label>
          </div>

          {observations.isPending && (
            <p role="status">Loading survey observations…</p>
          )}
          {observations.isError && (
            <p role="alert" className="surveys-error">
              {surveyError(observations.error)}
            </p>
          )}
          {observations.isSuccess && observationRows.length === 0 && (
            <p className="surveys-meta">No observations recorded yet.</p>
          )}
          {observationRows.length > 0 && (
            <ul className="surveys-list">
              {observationRows.map((obs) => (
                <li key={obs.id} className="surveys-card">
                  <div className="surveys-card-header">
                    <strong>
                      {obs.reference} · {obs.household_label}
                    </strong>
                    <span>{obs.verification_status}</span>
                  </div>
                  <p className="surveys-meta">
                    Observed {obs.observed_on} · {obs.source_method} · Water:{" "}
                    {obs.water_source || "Not recorded"} · Sanitation:{" "}
                    {obs.sanitation_type || "Not recorded"}
                  </p>
                  <p className="surveys-meta">
                    Electricity: {obs.electricity_access || "Not recorded"} ·
                    Waste: {obs.waste_management || "Not recorded"}
                  </p>
                  {obs.notes && <p className="surveys-meta">{obs.notes}</p>}
                  <div className="surveys-actions">
                    <button
                      type="button"
                      disabled={verifyMutation.isPending}
                      onClick={() =>
                        verifyMutation.mutate({
                          id: obs.id,
                          verification_status: "VERIFIED",
                        })
                      }
                    >
                      Verify
                    </button>
                    <button
                      type="button"
                      disabled={verifyMutation.isPending}
                      onClick={() =>
                        verifyMutation.mutate({
                          id: obs.id,
                          verification_status: "NEEDS_REVIEW",
                        })
                      }
                    >
                      Needs review
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </section>
  );
}
