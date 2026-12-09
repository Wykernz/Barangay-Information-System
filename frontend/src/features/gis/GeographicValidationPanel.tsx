import {
  useEffect,
  useRef,
  useState,
} from "react";

import axios from "axios";

import {
  geographicValidationApi,
  type GeographicClassification,
  type GeographicValidationRequest,
  type GeographicValidationSnapshot,
} from "./geographicValidationApi";

import "./geographic-validation.css";

type Props = {
  locationId: string | null;
  enabled: boolean;
  active: boolean;
  online: boolean;
  disabled?: boolean;
};

const classificationLabels: Record<
  GeographicClassification,
  string
> = {
  INSIDE: "Inside barangay boundary",
  OUTSIDE: "Outside barangay boundary",
  UNCERTAIN: "GPS accuracy overlaps boundary",
  UNKNOWN: "Geographic validation unavailable",
};

const availabilityLabels: Record<string, string> = {
  SCOPE_NOT_CONFIGURED:
    "The geographic validation scope is not configured.",

  MISSING_SELECTION:
    "No boundary selection has been configured.",

  MISSING_BOUNDARY:
    "No approved boundary is active.",

  BOUNDARY_NOT_APPROVED:
    "The selected boundary has not been approved.",

  UNSUPPORTED_POLICY:
    "The boundary validation policy is unsupported.",

  MISSING_TOLERANCE_POLICY:
    "An approved tolerance policy is required.",

  INACTIVE_HOUSING_UNIT:
    "This physical property is inactive.",

  LOCATION_SUPERSEDED:
    "This location has been replaced by a newer revision.",

  MISSING_CURRENT_LOCATION:
    "No current location revision is available.",
};

function errorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;

    if (status === 401 || status === 403) {
      return "Your account does not have permission for this geographic validation operation.";
    }

    if (status === 404) {
      return "The location or geographic validation service is unavailable.";
    }

    if (status === 409) {
      return "The location or boundary changed. Refresh the property and validation status before continuing.";
    }

    if (status === 503) {
      return "Geographic validation is not configured or is temporarily unavailable.";
    }

    if (status === 400) {
      return "Validation could not be completed. Check the active boundary and validation policy.";
    }
  }

  return "The server could not confirm geographic validation. Check your connection and retry.";
}

export default function GeographicValidationPanel({
  locationId,
  enabled,
  active,
  online,
  disabled = false,
}: Props) {
  const [snapshot, setSnapshot] =
    useState<GeographicValidationSnapshot | null>(null);

  const [loading, setLoading] = useState(false);
  const [validating, setValidating] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  const pendingOperation =
    useRef<GeographicValidationRequest | null>(null);

  const requestController =
    useRef<AbortController | null>(null);

  const generation = useRef(0);

  useEffect(() => {
    const currentGeneration = ++generation.current;

    const controller = new AbortController();

    requestController.current?.abort();
    requestController.current = controller;

    pendingOperation.current = null;

    setSnapshot(null);
    setError("");
    setLoading(false);
    setValidating(false);

    if (!enabled || !online || !locationId) {
      return () => controller.abort();
    }

    setLoading(true);

    void geographicValidationApi
      .read(locationId, controller.signal)
      .then((result) => {
        if (
          !controller.signal.aborted &&
          generation.current === currentGeneration
        ) {
          setSnapshot(result);
        }
      })
      .catch((failure) => {
        if (
          !controller.signal.aborted &&
          generation.current === currentGeneration
        ) {
          setError(errorMessage(failure));
        }
      })
      .finally(() => {
        if (
          !controller.signal.aborted &&
          generation.current === currentGeneration
        ) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [locationId, enabled, online, refresh]);

  async function validateLocation() {
    if (
      !enabled ||
      !active ||
      !online ||
      disabled ||
      !locationId ||
      !snapshot?.available ||
      !snapshot.selection_revision ||
      snapshot.current_location_id !== locationId ||
      loading ||
      validating
    ) {
      return;
    }

    const controller = requestController.current;

    if (!controller || controller.signal.aborted) {
      return;
    }

    const currentGeneration = generation.current;

    setValidating(true);
    setError("");

    try {
      const payload =
        pendingOperation.current ?? {
          expected_selection_revision:
            snapshot.selection_revision,
          operation_id: crypto.randomUUID(),
        };

      pendingOperation.current = payload;

      const result =
        await geographicValidationApi.validate(
          locationId,
          payload,
          controller.signal,
        );

      if (
        controller.signal.aborted ||
        generation.current !== currentGeneration
      ) {
        return;
      }

      pendingOperation.current = null;

      setSnapshot(result);
    } catch (failure) {
      if (
        controller.signal.aborted ||
        generation.current !== currentGeneration
      ) {
        return;
      }

      setError(errorMessage(failure));

      if (
        axios.isAxiosError(failure) &&
        failure.response &&
        failure.response.status < 500
      ) {
        pendingOperation.current = null;
        setSnapshot(null);
      }
    } finally {
      if (
        !controller.signal.aborted &&
        generation.current === currentGeneration
      ) {
        setValidating(false);
      }
    }
  }

  const currentSnapshot =
    snapshot?.location_id === locationId
      ? snapshot
      : null;

  const evidence = currentSnapshot?.evidence;

  const currentEvidence =
    online &&
    !error &&
    !validating &&
    currentSnapshot?.available &&
    currentSnapshot.freshness === "CURRENT" &&
    currentSnapshot.authoritative &&
    currentSnapshot.current_location_id === locationId &&
    evidence?.location_id === locationId;

  let status = "UNKNOWN";
  let heading = "Geographic validation unavailable";

  if (!enabled) {
    heading = "Geographic validation service disabled";
  } else if (!locationId) {
    heading = "No saved location";
  } else if (!online) {
    heading = "Offline — validation requires connection";
  } else if (loading) {
    heading = "Checking geographic validation";
  } else if (validating) {
    heading = "Validating saved location";
  } else if (error) {
    heading = "Validation status not confirmed";
  } else if (currentSnapshot?.freshness === "STALE") {
    status = "STALE";
    heading = "Previous validation is stale";
  } else if (
    currentSnapshot?.freshness === "NOT_VALIDATED"
  ) {
    status = "PENDING";
    heading = "Not yet geographically validated";
  } else if (currentEvidence && evidence) {
    status = evidence.classification;

    heading =
      classificationLabels[evidence.classification] ??
      classificationLabels.UNKNOWN;
  }

  const canRequestValidation = Boolean(
    enabled &&
    active &&
    online &&
    !disabled &&
    locationId &&
    currentSnapshot?.available &&
    currentSnapshot.selection_revision &&
    currentSnapshot.current_location_id === locationId &&
    !loading &&
    !validating,
  );

  return (
    <section
      className="gv-panel"
      aria-label="Authoritative geographic validation"
      aria-busy={loading || validating}
    >
      <header className="gv-header">
        <span className="gv-eyebrow">
          GEOGRAPHIC VALIDATION
        </span>

        <span className="gv-server-label">
          Server-based
        </span>
      </header>

      <div
        className={`gv-status gv-status-${status.toLowerCase()}`}
        role="status"
      >
        <span
          className="gv-status-dot"
          aria-hidden="true"
        />

        <div>
          <strong>{heading}</strong>

          <p>
            {currentEvidence
              ? "Current evidence as of the last server response."
              : "No current authoritative classification is confirmed."}
          </p>
        </div>
      </div>

      {online &&
        !error &&
        currentSnapshot?.availability_reason && (
          <p className="gv-notice">
            {availabilityLabels[
              currentSnapshot.availability_reason
            ] ??
              "Geographic validation is unavailable for this location."}
          </p>
        )}

      {online &&
        !error &&
        !loading &&
        !validating &&
        evidence && (
          <div className="gv-evidence">
            <h4>
              {currentEvidence
                ? "Validation evidence"
                : "Historical or unconfirmed evidence"}
            </h4>

            <dl>
              <div>
                <dt>Recorded classification</dt>

                <dd>
                  {classificationLabels[
                    evidence.classification
                  ] ?? "Unknown"}
                </dd>
              </div>

              <div>
                <dt>Evidence freshness</dt>
                <dd>{currentSnapshot.freshness}</dd>
              </div>

              <div>
                <dt>GPS accuracy</dt>

                <dd>
                  {evidence.accuracy_m === null
                    ? "Not recorded"
                    : `${evidence.accuracy_m} m`}
                </dd>
              </div>

              <div>
                <dt>Distance to boundary</dt>

                <dd>
                  {evidence.distance_to_boundary_m === null
                    ? "Unavailable"
                    : `${evidence.distance_to_boundary_m} m`}
                </dd>
              </div>

              <div>
                <dt>Recorded tolerance</dt>

                <dd>
                  {evidence.tolerance_m === null
                    ? "Unavailable"
                    : `${evidence.tolerance_m} m`}
                </dd>
              </div>
            </dl>

            <details className="gv-technical">
              <summary>Evidence details</summary>

              <dl>
                <div>
                  <dt>Evidence ID</dt>
                  <dd>{evidence.id}</dd>
                </div>

                <div>
                  <dt>Boundary version ID</dt>

                  <dd>
                    {evidence.boundary_version_id ??
                      "Unavailable"}
                  </dd>
                </div>

                <div>
                  <dt>Algorithm version</dt>
                  <dd>{evidence.algorithm_version}</dd>
                </div>

                <div>
                  <dt>Measurement policy</dt>
                  <dd>{evidence.metric_policy_version}</dd>
                </div>

                <div>
                  <dt>Tolerance policy</dt>

                  <dd>
                    {evidence.tolerance_policy_version}
                  </dd>
                </div>

                <div>
                  <dt>Reason</dt>
                  <dd>{evidence.reason}</dd>
                </div>
              </dl>
            </details>
          </div>
        )}

      {online &&
        !error &&
        Boolean(currentSnapshot?.stale_reasons.length) && (
          <div className="gv-notice">
            <strong>Evidence needs review</strong>

            <ul>
              {currentSnapshot?.stale_reasons.map(
                (reason) => (
                  <li key={reason}>
                    {reason.replace(/_/g, " ").toLowerCase()}
                  </li>
                ),
              )}
            </ul>
          </div>
        )}

      {error && (
        <p className="gv-error" role="alert">
          {error}
        </p>
      )}

      {enabled && locationId && online && (
        <div className="gv-actions">
          <button
            type="button"
            disabled={!canRequestValidation}
            onClick={() => void validateLocation()}
          >
            {validating
              ? "Validating..."
              : pendingOperation.current
                ? "Retry validation"
                : evidence
                  ? "Revalidate location"
                  : "Validate location"}
          </button>

          <button
            type="button"
            className="secondary"
            disabled={loading || validating}
            onClick={() => setRefresh((value) => value + 1)}
          >
            Refresh status
          </button>
        </div>
      )}

      <p className="gv-disclaimer">
        Staff verification is separate. Geographic
        validation does not determine residency or
        legal jurisdiction. The displayed map boundary
        is indicative only.
      </p>
    </section>
  );
}