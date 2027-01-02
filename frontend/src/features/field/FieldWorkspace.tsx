import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { Link } from "react-router-dom";
import { api, getSession } from "../../api";
import { watchLifecycleChange } from "../../pwa/lifecycle";
import { OfflinePreparation } from "../../pwa/OfflineRecords";
import { uploadLocationCommand } from "../../pwa/locationCommand";
import { checkServerStatus, type Connection } from "../../pwa/connection";
import {
  formatRateLimitMessage,
  getRateLimitWaitSeconds,
  isRateLimitedError,
  RateLimitError,
} from "../../rateLimit";
import { retryLocationUpload } from "../../pwa/locationRetry";
import {
  BatchSyncInterrupted,
  synchronizeLocationBatch,
  type BatchSyncResult,
} from "../../pwa/locationBatchSync";
import {
  loadCurrentPropertyLocation,
  propertyMapUrl,
  revisionCoordinates,
  type CurrentPropertyLocation,
} from "../gis/properties";
import {
  offlineSnapshotInfo,
  assertLocationUploadAllowed,
  conflictedPropertyIds,
  markQueuedLocationConflict,
  removeQueuedLocation,
  unlockOfflineSnapshot,
  type OfflineSnapshot,
} from "../../pwa/offlineVault";

function synchronizationError(error: unknown, fallback: string): string {
  if (isRateLimitedError(error)) {
    return formatRateLimitMessage(getRateLimitWaitSeconds(error), "sync");
  }
  if (axios.isAxiosError(error)) {
    if (error.response?.status === 401)
      return "Authentication required. Sign in again with the account that prepared this copy. The location remains queued.";
    if (error.response?.status === 403)
      return "Permission denied. Ask an administrator to review your location permissions. The location remains queued.";
  }
  return error instanceof Error ? error.message : fallback;
}

export function LocationSync() {
  const [pin, setPin] = useState("");
  const [snapshot, setSnapshot] = useState<OfflineSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const retryController = useRef<AbortController | null>(null);
  const probeController = useRef<AbortController | null>(null);
  const uploadInProgress = useRef(false);
  const [batchResult, setBatchResult] = useState<BatchSyncResult | null>(null);
  const screen = useRef(new AbortController());
  const currentScreen = () =>
    !screen.current.signal.aborted && !document.hidden;
  const [connection, setConnection] = useState<Connection>("checking");
  const [conflicts, setConflicts] = useState<
    Record<string, CurrentPropertyLocation | "unavailable">
  >({});
  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((current) => (current <= 1 ? 0 : current - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds > 0]);
  function lockWorkspace() {
    screen.current.abort();
    retryController.current?.abort();
    probeController.current?.abort();
    setSnapshot(null);
    setPin("");
    setConflicts({});
    setBatchResult(null);
    setMessage("");
    setCooldownSeconds(0);
    if (!document.hidden) screen.current = new AbortController();
  }
  useEffect(() => {
    const unwatchCopy = watchLifecycleChange("offline-copy", lockWorkspace);
    const unwatchSession = watchLifecycleChange("session", lockWorkspace);
    return () => {
      unwatchCopy();
      unwatchSession();
    };
  }, []);
  async function probe(throwOnRateLimit = false): Promise<boolean> {
    probeController.current?.abort();
    setConnection("checking");
    const controller = new AbortController();
    probeController.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 6000);
    try {
      const result = await checkServerStatus(controller.signal);
      if (
        controller.signal.aborted ||
        probeController.current !== controller ||
        document.hidden
      )
        return false;
      setConnection(result.connection);
      if (result.rateLimited) {
        setCooldownSeconds(result.retryAfter ?? 0);
        setMessage(formatRateLimitMessage(result.retryAfter, "sync"));
        if (throwOnRateLimit) throw new RateLimitError(result.retryAfter);
        return false;
      }
      return result.connection === "reachable";
    } finally {
      window.clearTimeout(timeout);
    }
  }
  useEffect(() => {
    screen.current = new AbortController();
    const lock = () => {
      if (document.hidden) {
        screen.current.abort();
        retryController.current?.abort();
        setSnapshot(null);
        setPin("");
        setConflicts({});
        setBatchResult(null);
        setMessage("");
        setCooldownSeconds(0);
      } else {
        screen.current = new AbortController();
        void probe();
      }
    };
    const online = () => void probe();
    const offline = () => {
      lockWorkspace();
      setConnection("unavailable");
      setMessage(
        "Connection lost. Synchronization stopped; unconfirmed locations remain encrypted on this device.",
      );
    };
    document.addEventListener("visibilitychange", lock);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    void probe();
    const expireWorkspace = () => {
      screen.current.abort();
      retryController.current?.abort();
      probeController.current?.abort();
      setSnapshot(null);
      setPin("");
      setConflicts({});
      setBatchResult(null);
      setMessage("");
      setCooldownSeconds(0);

      if (!document.hidden) {
        screen.current = new AbortController();
      }
    };

    const expiry = window.setInterval(() => {
      void offlineSnapshotInfo()
        .then((info) => {
          if (!info) expireWorkspace();
        })
        .catch(expireWorkspace);
    }, 30000);
    return () => {
      screen.current.abort();
      retryController.current?.abort();
      probeController.current?.abort();
      document.removeEventListener("visibilitychange", lock);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      window.clearInterval(expiry);
    };
  }, []);
  async function review() {
    const requestScreen = screen.current;
    if (!currentScreen()) return;
    setBusy(true);
    setMessage("");
    try {
      const session = await getSession();
      const info = await offlineSnapshotInfo();
      if (
        !session ||
        session.health_only ||
        !info ||
        session.username !== info.owner
      )
        throw new Error(
          "Sign in with the staff account that prepared this copy.",
        );
      const opened = await unlockOfflineSnapshot(pin);
      if (requestScreen.signal.aborted || document.hidden) return;
      setSnapshot(opened);

      const restoredConflicts: Record<
        string,
        CurrentPropertyLocation | "unavailable"
      > = {};

      for (const id of opened.locationConflictIds ?? []) {
        restoredConflicts[id] = "unavailable";
      }

      setConflicts(restoredConflicts);
      setBatchResult(null);
    } catch (error) {
      if (requestScreen.signal.aborted || document.hidden) return;

      setSnapshot(null);
      setMessage(synchronizationError(error, "Queue unavailable."));
    } finally {
      setBusy(false);
    }
  }
  async function readConflict(operationId: string, housingUnit: string) {
    const requestScreen = screen.current;
    if (!currentScreen()) return;
    try {
      setConflicts((current) => ({ ...current, [operationId]: "unavailable" }));
      const result = await loadCurrentPropertyLocation(housingUnit);
      if (requestScreen.signal.aborted || document.hidden) return;
      setConflicts((current) => ({ ...current, [operationId]: result }));
    } catch (error) {
      if (requestScreen.signal.aborted || document.hidden) return;

      setConflicts((current) => ({
        ...current,
        [operationId]: "unavailable",
      }));

      if (
        axios.isAxiosError(error) &&
        (!error.response ||
          error.response.status === 401 ||
          error.response.status === 403 ||
          error.response.status >= 500)
      ) {
        throw error;
      }
    }
  }
  async function upload(operationIds: string[]) {
    if (
      !snapshot ||
      busy ||
      cooldownSeconds > 0 ||
      uploadInProgress.current ||
      retryController.current ||
      !currentScreen()
    ) {
      return;
    }

    uploadInProgress.current = true;

    const requestScreen = screen.current;

    const ensureScreen = () => {
      if (requestScreen.signal.aborted || document.hidden) {
        throw new DOMException("Sync screen locked.", "AbortError");
      }
    };

    setBusy(true);
    setMessage("");
    setBatchResult(null);

    try {
      if (!(await probe(true))) {
        throw new Error(
          "Barangay database is unavailable. The encrypted queue was not changed.",
        );
      }

      ensureScreen();

      const session = await getSession();
      const info = await offlineSnapshotInfo();

      ensureScreen();

      if (
        !session ||
        session.health_only ||
        !info ||
        session.username !== info.owner
      ) {
        throw new Error("Staff access changed. Queue upload stopped.");
      }

      const expiresAt = info.expiresAt;

      const ensureActive = () => {
        ensureScreen();

        if (Date.now() >= expiresAt) {
          throw new Error("Offline copy expired. Synchronization stopped.");
        }
      };

      const current = await unlockOfflineSnapshot(pin);

      ensureActive();

      const operations = [...(current.queuedLocations ?? [])];

      const result = await synchronizeLocationBatch({
        operations,
        selectedIds: operationIds,
        blockedPropertyIds: [...conflictedPropertyIds(current)],
        ensureActive,

        upload: async (stored) => {
          const activeSession = await getSession();
          const activeInfo = await offlineSnapshotInfo();

          ensureActive();

          if (
            !activeSession ||
            activeSession.health_only ||
            !activeInfo ||
            activeSession.username !== session.username ||
            activeInfo.owner !== info.owner ||
            activeInfo.expiresAt !== expiresAt
          ) {
            throw new Error(
              "Staff access or offline copy changed. Upload stopped.",
            );
          }

          const latest = await unlockOfflineSnapshot(pin);

          ensureActive();
          assertLocationUploadAllowed(latest, stored);

          await uploadLocationCommand(stored, requestScreen.signal);
        },

        confirm: async (stored) => {
          ensureActive();

          const updated = await removeQueuedLocation(pin, stored.operation_id);

          ensureActive();

          setSnapshot(updated);

          setConflicts((value) => {
            const next = { ...value };
            delete next[stored.operation_id];
            return next;
          });
        },

        isConflict: (error) =>
          axios.isAxiosError(error) && error.response?.status === 409,

        onConflict: async (stored) => {
          ensureActive();

          const updated = await markQueuedLocationConflict(
            pin,
            stored.operation_id,
          );

          ensureActive();

          setSnapshot(updated);

          await readConflict(stored.operation_id, stored.housing_unit);

          ensureActive();
        },

        onProgress: (progress) => {
          ensureActive();
          setBatchResult(progress);
        },
      });

      ensureActive();

      setBatchResult(result);

      setMessage(
        `${result.uploaded.length} uploaded; ` +
          `${result.conflicts.length} conflict(s); ` +
          `${result.blocked.length} dependent operation(s) retained. ` +
          "Conflicts require explicit staff review. " +
          "Uploaded locations remain unverified until reviewed in GIS.",
      );
    } catch (error) {
      if (requestScreen.signal.aborted || document.hidden) {
        return;
      }

      if (error instanceof BatchSyncInterrupted) {
        setBatchResult(error.result);

        if (isRateLimitedError(error.originalError)) {
          const wait = getRateLimitWaitSeconds(error.originalError);
          setCooldownSeconds(wait ?? 0);
        }

        setMessage(
          synchronizationError(
            error.originalError,
            "Synchronization interrupted. Unconfirmed operations remain queued.",
          ),
        );
      } else {
        if (isRateLimitedError(error)) {
          const wait = getRateLimitWaitSeconds(error);
          setCooldownSeconds(wait ?? 0);
        }
        setMessage(
          synchronizationError(
            error,
            "Synchronization failed. Unconfirmed operations remain queued.",
          ),
        );
      }
    } finally {
      uploadInProgress.current = false;
      setBusy(false);
    }
  }
  async function discard(operationId: string) {
    if (
      busy ||
      uploadInProgress.current ||
      retryController.current ||
      !currentScreen()
    )
      return;

    const requestScreen = screen.current;

    setBusy(true);
    try {
      const updated = await removeQueuedLocation(pin, operationId);

      if (requestScreen.signal.aborted || document.hidden) return;
      setSnapshot(updated);
      setConflicts((value) => {
        const next = { ...value };
        delete next[operationId];
        return next;
      });
      setMessage(
        "Queued location discarded. The database location was not changed.",
      );
    } catch (error) {
      if (requestScreen.signal.aborted || document.hidden) return;

      setMessage(
        error instanceof Error
          ? error.message
          : "Could not discard queued location.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function retryWhileOpen(operationId: string) {
    if (
      !snapshot ||
      busy ||
      cooldownSeconds > 0 ||
      uploadInProgress.current ||
      retryController.current ||
      !currentScreen()
    )
      return;
    const stored = snapshot.queuedLocations?.find(
      (item) => item.operation_id === operationId,
    );
    if (!stored) return;
    const controller = new AbortController();
    retryController.current = controller;
    setBusy(true);
    setMessage("Retrying this location while the sync screen stays open...");
    try {
      const attempts = await retryLocationUpload(stored, {
        signal: controller.signal,
        ready: () => probe(true),
        authorize: async () => {
          const session = await getSession();
          const info = await offlineSnapshotInfo();
          if (
            !session ||
            session.health_only ||
            !info ||
            session.username !== info.owner
          )
            throw new Error("Staff access changed. Queue upload stopped.");
          const current = await unlockOfflineSnapshot(pin);
          if (controller.signal.aborted || document.hidden) {
            throw new DOMException("Sync stopped.", "AbortError");
          }

          assertLocationUploadAllowed(current, stored);
        },
        send: uploadLocationCommand,
      });
      if (controller.signal.aborted || document.hidden) return;
      const updated = await removeQueuedLocation(pin, operationId);
      if (controller.signal.aborted || document.hidden) return;
      setSnapshot(updated);
      setConflicts((value) => {
        const next = { ...value };
        delete next[operationId];
        return next;
      });

      setBatchResult(null);

      setMessage(
        `Location uploaded after ${attempts} attempt(s). It remains unverified until GIS review.`,
      );
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 409) {
        if (!controller.signal.aborted && !document.hidden) {
          try {
            const updated = await markQueuedLocationConflict(pin, operationId);

            if (controller.signal.aborted || document.hidden) return;

            setSnapshot(updated);

            await readConflict(operationId, stored.housing_unit);
          } catch (lookupError) {
            if (!controller.signal.aborted && currentScreen()) {
              setMessage(
                synchronizationError(
                  lookupError,
                  "Conflict details unavailable. The location remains queued.",
                ),
              );
            }
            return;
          }

          if (controller.signal.aborted || document.hidden || !currentScreen())
            return;

          setMessage(
            "Revision conflict. Automatic retry stopped; the location remains queued.",
          );
        }
      } else if (controller.signal.aborted || document.hidden) {
        return;
      } else {
        if (isRateLimitedError(error)) {
          const wait = getRateLimitWaitSeconds(error);
          setCooldownSeconds(wait ?? 0);
        }
        setMessage(
          synchronizationError(
            error,
            "Synchronization failed. The location remains queued.",
          ),
        );
      }
    } finally {
      if (retryController.current === controller)
        retryController.current = null;
      setBusy(false);
    }
  }
  return (
    <section className="panel field-upload-panel" aria-label="Location sync">
      <h2>Location sync</h2>
      {!snapshot && (
        <p className="field-upload-intro">
          Unlock your saved locations using your offline PIN.
        </p>
      )}
      {busy && (
        <p role="status">
          Synchronizing or reviewing queue. Keep this screen open.
        </p>
      )}
      {snapshot && (
        <p role="status">
          Pending synchronization: {snapshot.queuedLocations?.length ?? 0}
        </p>
      )}
      <details className="field-sync-help">
        <summary>About synchronization</summary>
        <p>
          Saved locations are encrypted on this device until uploaded. Staff
          verification happens separately.
        </p>
        <p>
          Upload one location or all queued locations after reconnecting.
          Resolve property conflicts before continuing with that property.
          Manual retry makes at most three attempts while this screen stays open
          and unlocked.
        </p>
      </details>
      <p role="status" className={`field-sync-connection is-${connection}`}>
        Database connection:{" "}
        {connection === "reachable"
          ? "reachable"
          : connection === "checking"
            ? "checking"
            : "unavailable"}
      </p>
      <button
        type="button"
        disabled={busy || cooldownSeconds > 0}
        onClick={() => void probe()}
      >
        Check database
      </button>
      <label>
        Offline app PIN{" "}
        <input
          type="password"
          inputMode="numeric"
          autoComplete="new-password"
          value={pin}
          onChange={(event) => setPin(event.target.value)}
          minLength={8}
          maxLength={16}
        />
      </label>
      <button
        type="button"
        className="field-sync-primary"
        disabled={busy || pin.length < 8}
        onClick={() => void review()}
      >
        Review queued locations
      </button>
      {(snapshot || busy || pin) && (
        <button
          type="button"
          className="field-sync-secondary"
          onClick={lockWorkspace}
        >
          Lock sync workspace
        </button>
      )}
      {snapshot?.queuedLocations?.length ? (
        <button
          type="button"
          className="field-sync-primary"
          disabled={
            busy ||
            cooldownSeconds > 0 ||
            connection !== "reachable" ||
            !pin ||
            (() => {
              const blocked = conflictedPropertyIds(snapshot);
              return !(snapshot.queuedLocations ?? []).some(
                (item) => !blocked.has(item.housing_unit),
              );
            })()
          }
          onClick={() => {
            const blocked = conflictedPropertyIds(snapshot);
            const eligible = snapshot.queuedLocations!
              .filter((item) => !blocked.has(item.housing_unit))
              .map((item) => item.operation_id);

            if (eligible.length) void upload(eligible);
          }}
        >
          Upload eligible queued locations
        </button>
      ) : null}
      {snapshot && conflictedPropertyIds(snapshot).size > 0 && (
        <p role="status">
          Properties with unresolved revision conflicts are excluded from
          bulk upload. Their queued locations remain available for review.
        </p>
      )}
      {snapshot?.queuedLocations?.map((item) => {
        const conflict =
          conflicts[item.operation_id] ??
          (snapshot.locationConflictIds?.includes(item.operation_id)
            ? "unavailable"
            : undefined);

        const propertyBlocked = conflictedPropertyIds(snapshot).has(
          item.housing_unit,
        );
        const propertyReference =
          snapshot.housingUnits?.find((row) => row.id === item.housing_unit)
            ?.personId || item.housing_unit;

        return (
          <div className="field-upload-item" key={item.operation_id}>
            <h3>{propertyReference}</h3>
            <p>
              <strong>
                {conflict
                  ? "Revision conflict"
                  : propertyBlocked
                    ? "Blocked by unresolved property conflict"
                    : "Saved locally - pending synchronization"}
              </strong>
            </p>
            <p>
              {item.coordinates[1]}, {item.coordinates[0]}
            </p>
            <p>{item.source} · Unverified</p>
            <p className="field-sync-collected">
              Collected {new Date(item.queued_at).toLocaleString()}
            </p>
            <button
              type="button"
              disabled={
                busy ||
                cooldownSeconds > 0 ||
                !pin ||
                propertyBlocked ||
                connection !== "reachable"
              }
              className="field-sync-primary"
              onClick={() => void upload([item.operation_id])}
            >
              Upload location
            </button>
            <button
              type="button"
              disabled={
                busy || cooldownSeconds > 0 || !pin || propertyBlocked
              }
              className="field-sync-secondary"
              onClick={() => void retryWhileOpen(item.operation_id)}
            >
              Retry up to 3 times while open
            </button>
            {propertyBlocked && !conflict && (
              <p role="status">
                Resolve the earlier property conflict before uploading this
                operation.
              </p>
            )}
            {conflict && (
              <div role="alert">
                <p>
                  Queued point: {item.coordinates[1]}, {item.coordinates[0]} ·
                  expected revision {item.expected_location ?? "none"}.
                </p>
                {conflict === "unavailable" ? (
                  <p>
                    Current database point unavailable. Keep this command queued
                    until access is restored.
                  </p>
                ) : (
                  <p>
                    Current database point:{" "}
                    {revisionCoordinates(conflict.revision)} · revision{" "}
                    {conflict.revision?.id ?? "none"} ·{" "}
                    {conflict.revision?.verification_status ?? "not recorded"}.
                    Current count: {conflict.count}.
                  </p>
                )}
                <button
                  type="button"
                  disabled={busy || connection !== "reachable"}
                  onClick={() => {
                    const requestScreen = screen.current;

                    void readConflict(
                      item.operation_id,
                      item.housing_unit,
                    ).catch((error) => {
                      if (!requestScreen.signal.aborted && !document.hidden) {
                        setMessage(
                          synchronizationError(
                            error,
                            "Conflict details unavailable.",
                          ),
                        );
                      }
                    });
                  }}
                >
                  Refresh conflict details
                </button>
                <Link to={propertyMapUrl(item.housing_unit)}>
                  Review property in GIS
                </Link>
                <button
                  type="button"
                  disabled={busy || !pin}
                  onClick={() => void discard(item.operation_id)}
                >
                  Discard queued location
                </button>
              </div>
            )}
          </div>
        );
      })}
      {snapshot && !snapshot.queuedLocations?.length && (
        <div className="field-sync-empty">
          <strong>No queued locations.</strong>
          <p>There are no saved locations waiting to upload.</p>
        </div>
      )}
      {snapshot && batchResult && (
        <section className="panel" aria-label="Synchronization results">
          <h3>Synchronization results</h3>
          <p>Uploaded: {batchResult.uploaded.length}</p>
          <p>Revision conflicts: {batchResult.conflicts.length}</p>
          <p>Dependent operations retained: {batchResult.blocked.length}</p>
          <p>Selected operations remaining: {batchResult.remaining.length}</p>
          {batchResult.stopped && (
            <p role="alert">
              Synchronization stopped. Review the remaining encrypted queue.
            </p>
          )}
        </section>
      )}
      {cooldownSeconds > 0 ? (
        <p role="status">
          {formatRateLimitMessage(cooldownSeconds, "sync")}
        </p>
      ) : (
        message && <p role="status">{message}</p>
      )}
    </section>
  );
}

type FieldOverview = {
  as_of: string;
  registered_persons: number;
  active_households: number;
  housing_units: number;
};
export default function FieldWorkspace() {
  const query = useQuery({
    queryKey: ["staff-overview"],
    queryFn: async () => (await api.get<FieldOverview>("overview/")).data,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const data = query.data;
  return (
    <div className="field-workspace">
      <div className="page-heading">
        <div>
          <p className="eyebrow">FIELD WORK</p>
          <h1>Fieldwork</h1>
          <p>
            Prepare for visits, record house locations and upload completed
            work.
          </p>
        </div>
        <button
          type="button"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {query.isFetching ? "Refreshing…" : "Refresh summary"}
        </button>
      </div>
      <details
        className="panel field-availability"
        aria-label="Field availability"
      >
        <summary>Current availability · Limited offline records</summary>
        <p>
          A reachable barangay server and staff session are required to edit
          records. A PIN-protected resident and household list can be prepared
          for read-only offline viewing.
        </p>
        <p>
          The housing map can propose a one-time device position for an online
          property draft. Staff must review and explicitly save it. Offline an
          encrypted house pin can be collected with its housing-unit ID.
          Reconnect to review and upload queued locations; conflicts require
          staff review.
        </p>
      </details>

      <section className="field-task-grid" aria-label="Fieldwork tasks">
        <article className="field-task">
          <span className="field-task-number">STEP 01</span>
          <h2>Prepare for fieldwork</h2>
          <p>Save secure offline records before leaving the barangay office.</p>
          <a className="field-task-primary" href="#prepare-offline">
            Prepare offline records
          </a>
        </article>

        <article className="field-task">
          <span className="field-task-number">STEP 02</span>
          <h2>Record house locations</h2>
          <p>Choose a property and record its position using GPS or the map.</p>
          <Link className="field-task-secondary" to="/field/map">
            Open field map
          </Link>
          <Link to="/gis/properties">Open desktop property map</Link>
        </article>

        <article className="field-task">
          <span className="field-task-number">STEP 03</span>
          <h2>Review and upload</h2>
          <p>Review locally saved locations and upload them when connected.</p>
          <Link className="field-task-secondary" to="/field/sync">
            Review pending uploads
          </Link>
        </article>
      </section>

      <section
        id="prepare-offline"
        className="field-preparation-section"
        aria-label="Prepare offline records"
      >
        <OfflinePreparation />
      </section>

      <details className="panel field-upload-details">
        <summary>Review local queue and synchronization</summary>
        <LocationSync />
      </details>

      {query.isPending && <p role="status">Loading database summary…</p>}
      {query.isError && (
        <section className="panel" role="alert">
          <h2>Summary unavailable</h2>
          <p>
            The staff summary could not be loaded. Check your connection and
            staff permissions, then select Refresh summary.
          </p>
        </section>
      )}
      {!query.isError && data && (
        <section aria-label="Database summary">
          <p>Reporting date: {data.as_of}</p>
          <div className="field-summary-grid">
            {[
              ["Registered persons", data.registered_persons, "/residents"],
              ["Active households", data.active_households, "/households"],
              ["Housing units", data.housing_units, "/housing"],
            ].map(([label, count, to]) => (
              <Link className="field-summary-card" to={String(to)} key={label}>
                <span>{label}</span>
                <strong>{count}</strong>
                <small>Open registry</small>
              </Link>
            ))}
          </div>
        </section>
      )}
      <section className="panel" aria-label="Field shortcuts">
        <h2>Prepare a visit</h2>
        <div className="field-shortcuts">
          <Link to="/households">
            <strong>Household registry</strong>
            <span>Review members, families and housing assignments.</span>
          </Link>
          <Link to="/residents">
            <strong>Resident registry</strong>
            <span>Find or register a person through the staff service.</span>
          </Link>
          <Link to="/gis">
            <strong>Housing map</strong>
            <span>
              View locations and propose a manual or device position. Saving
              requires GIS permissions and an online connection.
            </span>
          </Link>
          <Link to="/families">
            <strong>Family registry</strong>
            <span>Review family groups and dated membership history.</span>
          </Link>
        </div>
      </section>
    </div>
  );
}
