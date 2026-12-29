import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../../api";
import type { HousingUnit } from "./types";
import "./housing-lifecycle.css";

type Operation = "archive" | "restore" | "delete";

type Props = {
  unit: HousingUnit;
  disabled?: boolean;
  onPendingChange: (pending: boolean) => void;
  onChanged: (unit: HousingUnit) => void;
  onDeleted: () => void;
};

export default function HousingLifecycleControls({
  unit,
  disabled = false,
  onPendingChange,
  onChanged,
  onDeleted,
}: Props) {
  const [operation, setOperation] = useState<Operation | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [recoveryRequired, setRecoveryRequired] = useState(false);

  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => request.current?.abort();
  }, []);

  function choose(next: Operation) {
    if (pending || disabled || recoveryRequired) return;

    setOperation(next);
    setConfirmation("");
    setError("");
    setNotice("");
  }

  function cancel() {
    if (pending) return;

    setOperation(null);
    setConfirmation("");
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (
      !operation ||
      pending ||
      disabled ||
      recoveryRequired ||
      request.current
    ) {
      return;
    }

    if (operation === "delete" && confirmation !== "DELETE") {
      return;
    }

    const selectedOperation = operation;
    const controller = new AbortController();

    request.current = controller;

    setPending(true);
    onPendingChange(true);
    setError("");
    setNotice("");

    const url = `housing-units/${encodeURIComponent(unit.id)}/`;
    let mutationStarted = false;
    let keepParentLocked = false;

    try {
      await api.get("auth/csrf/", {
        signal: controller.signal,
      });

      controller.signal.throwIfAborted();

      mutationStarted = true;

      if (selectedOperation === "delete") {
        await api.delete(url, {
          signal: controller.signal,
        });

        controller.signal.throwIfAborted();

        onDeleted();
        return;
      }

      const { data } = await api.post<HousingUnit>(
        `${url}${selectedOperation}/`,
        {},
        { signal: controller.signal },
      );

      controller.signal.throwIfAborted();

      if (
        !data ||
        data.id !== unit.id ||
        data.is_active !== (selectedOperation === "restore")
      ) {
        throw new Error(
          "The server returned an unexpected housing lifecycle state.",
        );
      }

      onChanged(data);

      setNotice(
        selectedOperation === "archive"
          ? "Housing unit archived. Historical records have been retained."
          : "Housing unit restored to the active registry.",
      );

      setOperation(null);
      setConfirmation("");
    } catch (failure) {
      if (mutationStarted && !controller.signal.aborted) {
        keepParentLocked = true;
        setRecoveryRequired(true);
        setOperation(null);
        setConfirmation("");
      }
      if (controller.signal.aborted) return;

      const response = (
        failure as {
          response?: {
            status?: number;
            data?: { detail?: unknown };
          };
        }
      ).response;

      if (response?.status === 403) {
        setError(
          "Your account does not have permission to perform this operation.",
        );
      } else if (response?.status === 409) {
        setError(
          typeof response.data?.detail === "string"
            ? response.data.detail
            : "This housing unit has protected records. Review its history before continuing.",
        );
      } else if (response?.status === 404) {
        setError(
          "This housing unit is no longer available. Return to the housing registry and refresh the records.",
        );
      } else {
        setError(
          "The operation could not be confirmed. Refresh the housing record before trying again.",
        );
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
      }

      if (!controller.signal.aborted) {
        setPending(false);
        if (!keepParentLocked) {
          onPendingChange(false);
        }
      }
    }
  }

  if (recoveryRequired) {
    return (
      <section className="housing-lifecycle">
        <div role="alert">
          {error && <p>{error}</p>}
          <p>
            Reload the housing record and review its current status
            before attempting another lifecycle change.
          </p>
        </div>
        <button
          type="button"
          className="secondary"
          onClick={() => window.location.reload()}
        >
          Reload housing record
        </button>
      </section>
    );
  }

  return (
    <section
      className="panel housing-lifecycle"
      aria-label="Housing record management"
    >
      <header className="housing-lifecycle-heading">
        <h2>Manage housing record</h2>
        <p>
          Manage the status of this property without losing important historical
          information.
        </p>
      </header>

      <div className="housing-lifecycle-record">
        <div>
          <strong>{unit.label}</strong>
          <span>{unit.reference}</span>
        </div>

        <span
          className={`household-status ${unit.is_active ? "is-active" : ""}`}
        >
          {unit.is_active ? "Active" : "Archived"}
        </span>
      </div>

      {notice && (
        <p className="housing-lifecycle-notice" role="status">
          {notice}
        </p>
      )}

      <div className="housing-lifecycle-actions">
        <div className="housing-lifecycle-action">
          <div>
            <h3>
              {unit.is_active ? "Archive housing unit" : "Restore housing unit"}
            </h3>

            <p>
              {unit.is_active
                ? "Remove this property from active records while preserving its history."
                : "Return this property to the active housing registry."}
            </p>
          </div>

          <button
            type="button"
            className="secondary"
            disabled={disabled || pending}
            onClick={() => choose(unit.is_active ? "archive" : "restore")}
          >
            {unit.is_active ? "Archive" : "Restore"}
          </button>
        </div>

        <div className="housing-lifecycle-action">
          <div>
            <h3>Delete housing unit</h3>
            <p>
              Permanently remove an accidentally created housing record.
              Restricted to authorized accounts and records without protected
              history.
            </p>
          </div>

          <button
            type="button"
            className="housing-lifecycle-danger-outline"
            disabled={disabled || pending}
            onClick={() => choose("delete")}
          >
            Delete
          </button>
        </div>
      </div>

      {operation && (
        <form className="housing-lifecycle-confirmation" onSubmit={submit}>
          <h3>
            {operation === "delete"
              ? "Permanently delete this housing unit?"
              : operation === "archive"
                ? "Archive this housing unit?"
                : "Restore this housing unit?"}
          </h3>

          <p>
            <strong>{unit.label}</strong> ({unit.reference})
          </p>

          {operation === "delete" ? (
            <>
              <p>
                Permanent deletion cannot be undone. The server will reject
                deletion if this property has protected occupancy or geographic
                records.
              </p>

              <label>
                Type DELETE to confirm
                <input
                  value={confirmation}
                  disabled={pending}
                  autoComplete="off"
                  placeholder="DELETE"
                  onChange={(event) => setConfirmation(event.target.value)}
                />
              </label>
            </>
          ) : (
            <p>
              {operation === "archive"
                ? "Historical records will remain available. Properties with current or scheduled occupancy cannot be archived."
                : "The property will become active again. Existing historical records will be retained."}
            </p>
          )}

          {error && (
            <p role="alert" className="housing-lifecycle-error">
              {error}
            </p>
          )}

          <div className="housing-lifecycle-confirm-actions">
            <button
              type="button"
              className="secondary"
              disabled={pending}
              onClick={cancel}
            >
              Cancel
            </button>

            <button
              type="submit"
              className={
                operation === "delete" ? "housing-lifecycle-danger" : undefined
              }
              disabled={
                pending ||
                disabled ||
                (operation === "delete" && confirmation !== "DELETE")
              }
            >
              {pending
                ? "Processing..."
                : operation === "delete"
                  ? "Delete permanently"
                  : operation === "archive"
                    ? "Confirm archive"
                    : "Confirm restore"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
