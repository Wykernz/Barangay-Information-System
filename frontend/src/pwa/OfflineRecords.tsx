import type { ReactNode } from "react";
import { useFieldLocationDraft } from "./useFieldLocationDraft";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import { getSession } from "../api";
import { watchLifecycleChange } from "./lifecycle";
import { offlinePreparationAvailable } from "./mobileAccess";
import { loadResidents } from "../features/profiling/residentApi";

import {
  loadHouseholds,
  loadHousingUnits,
} from "../features/profiling/householdApi";

import { prepareLocationCommand } from "./locationCommand";
import { loadPreparedLocationRevisions } from "./offlineRevisions";
import OfflineCaptureMap from "./OfflineCaptureMap";
import GeographicValidationStatus from "../features/gis/GeographicValidationStatus";

import type { RecordRow } from "../demo/catalog";
import type { Position } from "../features/gis/api";

import {
  clearOfflineSnapshot,
  offlineSnapshotInfo,
  saveOfflineSnapshot,
  unlockOfflineSnapshot,
  validOfflinePin,
  queueLocationCommand,
  type OfflineSnapshot,
} from "./offlineVault";

const residentFields = ["id", "personId", "name", "purok", "status"];

const householdFields = ["id", "personId", "name", "purok", "status"];

function selectFields(row: RecordRow, fields: string[]): RecordRow {
  return Object.fromEntries(
    fields.map((field) => [field, row[field] ?? ""]),
  ) as RecordRow;
}

export function OfflinePreparation() {
  const [pin, setPin] = useState("");
  const [deviceLocked, setDeviceLocked] = useState(false);

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const preparation = useRef<AbortController | null>(null);
  const [confirmRemoval, setConfirmRemoval] = useState(false);

  const [info, setInfo] = useState<{
    owner: string;
    expiresAt: number;
  } | null>(null);

  useEffect(() => {
    void offlineSnapshotInfo()
      .then(setInfo)
      .catch(() =>
        setMessage("Offline storage is unavailable on this browser."),
      );
  }, []);

  useEffect(() => {
    const stop = () => {
      preparation.current?.abort();
      preparation.current = null;
      setPin("");
      setBusy(false);
      setDeviceLocked(false);
      setConfirmRemoval(false);
    };
    const visibility = () => {
      if (document.hidden) stop();
    };
    const unwatchSession = watchLifecycleChange("session", stop);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      unwatchSession();
      document.removeEventListener("visibilitychange", visibility);
      preparation.current?.abort();
      preparation.current = null;
    };
  }, []);

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || preparation.current || document.hidden) return;

    if (
      !offlinePreparationAvailable(
        window.isSecureContext,
        Boolean(globalThis.crypto?.subtle),
      )
    ) {
      setMessage(
        "Offline records require a browser-trusted HTTPS connection and encryption support.",
      );

      return;
    }

    if (!deviceLocked || !validOfflinePin(pin)) {
      setMessage(
        "Confirm the phone screen lock and enter an 8 to 16 digit PIN.",
      );

      return;
    }

    setBusy(true);
    setMessage("");

    const controller = new AbortController();
    preparation.current = controller;

    try {
      const session = await getSession();
      controller.signal.throwIfAborted();

      if (!session || session.health_only) {
        throw new Error("Staff registry access is required.");
      }

      const [residents, households, housingUnits] = await Promise.all([
        loadResidents(controller.signal),

        loadHouseholds(controller.signal),

        loadHousingUnits(controller.signal).catch(() => [] as RecordRow[]),
      ]);

      const preparedRevisions = await loadPreparedLocationRevisions(
        housingUnits.map((row) => row.id),
        controller.signal,
      ).then(
        (ids) => ({
          ids,
          status: "available" as const,
        }),

        () => ({
          ids: {},
          status: "unavailable" as const,
        }),
      );

      // Revalidate after the read; a revoked session
      // must not create a new offline copy.
      const current = await getSession();
      controller.signal.throwIfAborted();

      if (
        !current ||
        current.health_only ||
        current.username !== session.username
      ) {
        throw new Error("Your staff session changed. Sign in again.");
      }

      await saveOfflineSnapshot(
        session.username,
        pin,
        {
          residents: residents.map((row) => selectFields(row, residentFields)),

          households: households.map((row) =>
            selectFields(row, householdFields),
          ),

          housingUnits: housingUnits.map((row) =>
            selectFields(row, ["id", "personId"]),
          ),

          housingRevisionIds: preparedRevisions.ids,

          housingRevisionStatus: preparedRevisions.status,
        },
        controller.signal,
      );

      controller.signal.throwIfAborted();

      setInfo(await offlineSnapshotInfo());

      setMessage(
        `Offline copy saved: ${residents.length} residents, ${households.length} households and ${housingUnits.length} housing units for location collection.${
          preparedRevisions.status === "unavailable"
            ? " Current location revisions were unavailable; mapped corrections may conflict."
            : ""
        }`,
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      setMessage(
        error instanceof Error
          ? error.message
          : "Offline copy could not be saved.",
      );
    } finally {
      controller.abort();
      if (preparation.current === controller) {
        preparation.current = null;
        setPin("");
        setBusy(false);
      }
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await clearOfflineSnapshot();
      setInfo(null);
      setConfirmRemoval(false);
      setMessage("Offline copy removed from this browser.");
    } catch {
      setMessage("Offline copy could not be removed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="panel field-offline-preparation"
      aria-label="Offline records"
    >
      <h2>Offline read-only records</h2>

      <p>
        Save a limited resident and household list for this staff account. A
        device screen lock is required. The copy expires within seven days and
        is removed when access is revoked at the next connection. No photos,
        health records or complaint files are stored. Queued housing
        coordinates, if collected, stay encrypted under the same seven-day
        limit.
      </p>

      <form onSubmit={(event) => void prepare(event)}>
        <label>
          <input
            type="checkbox"
            checked={deviceLocked}
            onChange={(event) => setDeviceLocked(event.target.checked)}
          />{" "}
          This phone has a screen lock enabled
        </label>

        <h3 className="field-step">Protect your offline records</h3>
        <p className="field-save-note">
          Saving here encrypts the draft on this device. Upload and verification
          happen separately.
        </p>
        <label>
          Offline app PIN{" "}
          <input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            minLength={8}
            maxLength={16}
            pattern="[0-9]{8,16}"
            value={pin}
            onChange={(event) => setPin(event.target.value)}
          />
        </label>

        <button type="submit" disabled={busy}>
          {busy ? "Preparing copy..." : "Save offline copy"}
        </button>
      </form>

      {info && (
        <p>
          Copy for {info.owner}; expires{" "}
          {new Date(info.expiresAt).toLocaleString()}.
        </p>
      )}

      {info && (
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirmRemoval(true)}
        >
          Remove offline copy
        </button>
      )}
      {info && confirmRemoval && (
        <section aria-label="Confirm offline copy removal">
          <p role="alert">
            Removing this copy permanently discards any unsynchronized
            locations. Review synchronization before continuing.
          </p>
          <a href="/field/sync">Review pending synchronization</a>
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmRemoval(false)}
          >
            Keep offline copy
          </button>
          <button type="button" disabled={busy} onClick={() => void remove()}>
            Remove copy and unsynchronized locations
          </button>
        </section>
      )}

      {message && <p role="status">{message}</p>}
    </section>
  );
}

export type UnlockedFieldCopy = {
  snapshot: OfflineSnapshot;
  sessionIsCurrent: () => boolean;
  onQueued: (value: OfflineSnapshot) => boolean;
  lock: () => void;
};
export function OfflineRecords({
  renderUnlocked,
  field = false,
}: {
  renderUnlocked?: (copy: UnlockedFieldCopy) => ReactNode;
  field?: boolean;
} = {}) {
  const [pin, setPin] = useState("");

  const [info, setInfo] = useState<{
    owner: string;
    expiresAt: number;
  } | null>(null);

  const [snapshot, setSnapshot] = useState<OfflineSnapshot | null>(null);

  const [message, setMessage] = useState("");

  const [unlocking, setUnlocking] = useState(false);

  const lockVersion = useRef(0);

  const unlockInProgress = useRef(false);
  const metadataRequest = useRef(0);
  const [metadataState, setMetadataState] = useState<
    "checking" | "ready" | "error"
  >("checking");
  const refreshInfo = useCallback(async () => {
    lockCopy();
    const request = ++metadataRequest.current;
    setMetadataState("checking");
    try {
      const value = await offlineSnapshotInfo();
      if (request !== metadataRequest.current) return;
      setInfo(value);
      setMetadataState("ready");
      setMessage("");
    } catch {
      if (request !== metadataRequest.current) return;
      lockCopy();
      setInfo(null);
      setMetadataState("error");
      setMessage("Offline storage is unavailable.");
    }
  }, []);

  useEffect(() => {
    void refreshInfo();
    const foreground = () => {
      if (!document.hidden) void refreshInfo();
    };
    document.addEventListener("visibilitychange", foreground);
    window.addEventListener("online", foreground);
    window.addEventListener("offline", foreground);
    return () => {
      metadataRequest.current++;
      document.removeEventListener("visibilitychange", foreground);
      window.removeEventListener("online", foreground);
      window.removeEventListener("offline", foreground);
    };
  }, [refreshInfo]);

  // Invalidate asynchronous callbacks when
  // the offline records screen is removed.
  useEffect(() => {
    return () => {
      lockVersion.current += 1;
    };
  }, []);

  function lockCopy() {
    lockVersion.current += 1;

    setSnapshot(null);
    setPin("");
    setMessage("");
  }

  useEffect(() => {
    const unwatchCopy = watchLifecycleChange("offline-copy", () => {
      lockCopy();
      void refreshInfo();
    });
    const unwatchSession = watchLifecycleChange("session", lockCopy);
    return () => {
      unwatchCopy();
      unwatchSession();
    };
  }, [refreshInfo]);

  useEffect(() => {
    let disposed = false;
    const checkExpiry = () => {
      if (metadataState === "checking") return;
      if (info && Date.now() >= info.expiresAt) {
        lockVersion.current += 1;

        setSnapshot(null);
        setInfo(null);
        setPin("");

        // Purge only the expired envelope currently in storage. An old view
        // must never delete a newer copy prepared in another tab.
        const version = lockVersion.current;
        const request = ++metadataRequest.current;
        void offlineSnapshotInfo()
          .then((value) => {
            if (
              !disposed &&
              version === lockVersion.current &&
              request === metadataRequest.current
            )
              setInfo(value);
          })
          .catch(() => {});

        setMessage("Offline copy expired and was removed.");
      } else if (info) {
        const version = lockVersion.current;
        const request = ++metadataRequest.current;
        void offlineSnapshotInfo()
          .then((value) => {
            if (
              disposed ||
              version !== lockVersion.current ||
              request !== metadataRequest.current
            )
              return;
            if (
              !value ||
              value.owner !== info.owner ||
              value.expiresAt !== info.expiresAt
            ) {
              lockCopy();
              setInfo(value);
            }
          })
          .catch(() => {
            if (
              !disposed &&
              version === lockVersion.current &&
              request === metadataRequest.current
            )
              lockCopy();
          });
      }
    };

    const visibility = () => {
      if (document.hidden) {
        lockVersion.current += 1;

        setSnapshot(null);
        setPin("");
        setMessage("");
      }
    };

    const expiry = setInterval(checkExpiry, 30000);

    document.addEventListener("visibilitychange", visibility);

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", visibility);

      clearInterval(expiry);
    };
  }, [info, metadataState]);

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (unlockInProgress.current || document.hidden || !info) {
      return;
    }

    unlockInProgress.current = true;

    setUnlocking(true);
    setMessage("");

    const version = ++lockVersion.current;

    try {
      const opened = await unlockOfflineSnapshot(pin);

      if (document.hidden || version !== lockVersion.current) {
        throw new Error("Offline copy locked while the app was backgrounded.");
      }

      if (Date.now() >= info.expiresAt) {
        lockVersion.current += 1;

        setSnapshot(null);
        setInfo(null);

        await offlineSnapshotInfo();

        throw new Error("Offline copy expired and was removed.");
      }

      setSnapshot(opened);
      setMessage("");
    } catch (error) {
      if (document.hidden || version !== lockVersion.current) return;
      const currentInfo = await offlineSnapshotInfo().catch(() => null);
      if (document.hidden || version !== lockVersion.current) return;

      setInfo(currentInfo);
      setSnapshot(null);

      setMessage(
        error instanceof Error ? error.message : "Offline copy unavailable.",
      );
    } finally {
      unlockInProgress.current = false;

      setUnlocking(false);
      setPin("");
    }
  }

  // Each rendered unlocked session receives its
  // own version. Older callbacks cannot restore it.
  const sessionVersion = lockVersion.current;

  function sessionIsCurrent(): boolean {
    return Boolean(
      info &&
      !document.hidden &&
      sessionVersion === lockVersion.current &&
      Date.now() < info.expiresAt,
    );
  }

  function applyQueuedSnapshot(value: OfflineSnapshot): boolean {
    if (!sessionIsCurrent()) {
      return false;
    }

    setSnapshot((current) => {
      if (!current || !sessionIsCurrent()) {
        return current;
      }

      return value;
    });

    return true;
  }

  if (snapshot && renderUnlocked)
    return renderUnlocked({
      snapshot,
      sessionIsCurrent,
      onQueued: applyQueuedSnapshot,
      lock: lockCopy,
    });
  return (
    <main className={field ? "mobile-field-lock" : "status"}>
      <h1>
        {field ? "BIMS Field / Unlock prepared copy" : "Offline staff records"}
      </h1>
      {!field && (
        <nav className="field-navigation" aria-label="Field navigation">
          <a href="#prepared-records">Records</a>
          <a href="#field-geotagging">Geotagging</a>
          <a href="/field/sync">Synchronization when connected</a>
        </nav>
      )}

      {field ? (
        <p>
          Unlock prepared property references and encrypted local operations
          with your app PIN. Uploads require a separate, explicit
          synchronization.
        </p>
      ) : (
        <p>
          The barangay server is unavailable. Resident and household lists are
          read-only and may be out of date. House coordinates can be previewed
          and queued for review and upload after reconnection.
        </p>
      )}

      {metadataState === "checking" && (
        <p role="status">Checking prepared offline copy...</p>
      )}
      {!info && metadataState === "ready" && (
        <p>No current offline copy is available.</p>
      )}
      {!info && metadataState !== "checking" && (
        <p>
          Prepared copies are available only in the browser and site address
          where they were saved.
        </p>
      )}
      {!info && metadataState !== "checking" && (
        <button type="button" onClick={() => void refreshInfo()}>
          Check prepared copy again
        </button>
      )}

      {info && !snapshot && (
        <form onSubmit={(event) => void unlock(event)}>
          <p>
            Copy for {info.owner}; expires{" "}
            {new Date(info.expiresAt).toLocaleString()}.
          </p>

          <label>
            Offline app PIN{" "}
            <input
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              minLength={8}
              maxLength={16}
              value={pin}
              disabled={unlocking}
              onChange={(event) => setPin(event.target.value)}
              required
            />
          </label>

          <button type="submit" disabled={unlocking}>
            {unlocking
              ? "Unlocking copy..."
              : field
                ? "Unlock field copy"
                : "Unlock read-only copy"}
          </button>
        </form>
      )}

      {snapshot && (
        <>
          <button type="button" onClick={lockCopy}>
            Lock copy
          </button>

          <div id="prepared-records">
            <OfflineTable title="Residents" rows={snapshot.residents} />
          </div>

          <OfflineTable title="Households" rows={snapshot.households} />

          <OfflineLocationCapture
            key={sessionVersion}
            snapshot={snapshot}
            sessionIsCurrent={sessionIsCurrent}
            onQueued={applyQueuedSnapshot}
          />
        </>
      )}

      {message && <p role="alert">{message}</p>}
    </main>
  );
}

function OfflineLocationCapture({
  snapshot,
  sessionIsCurrent,
  onQueued,
}: {
  snapshot: OfflineSnapshot;

  sessionIsCurrent: () => boolean;

  onQueued: (value: OfflineSnapshot) => boolean;
}) {
  const [unit, setUnit] = useState("");

  const [pin, setPin] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const submissionInProgress = useRef(false);
  const {
    latitude,
    longitude,
    source,
    accuracy,
    gpsStatus,
    collectionMethod,
    positionRequest,
    setLatitude,
    setLongitude,
    setSource,
    setAccuracy,
    editCoordinate,
    selectMapPosition,
    proposeDevicePosition,
  } = useFieldLocationDraft(sessionIsCurrent, submissionInProgress);
  async function collect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    // Prevent repeated submissions before
    // React renders the disabled button.
    if (submissionInProgress.current || !sessionIsCurrent()) {
      return;
    }

    submissionInProgress.current = true;

    // Prevent an older GPS request from
    // changing the draft during encryption.
    positionRequest.current++;

    setBusy(true);
    setMessage("");

    try {
      if (!latitude.trim() || !longitude.trim()) {
        throw new Error("Latitude and longitude are required.");
      }

      const command = prepareLocationCommand({
        operationId: crypto.randomUUID(),

        housingUnit: unit,

        expectedLocation: snapshot.housingRevisionIds?.[unit] ?? null,

        longitude: Number(longitude),

        latitude: Number(latitude),

        source,

        collectionMethod,

        accuracy,

        queuedAt: new Date().toISOString(),
      });

      await queueLocationCommand(pin, command);

      // An encrypted operation may complete
      // after the user locks the application.
      // Never restore the previous session.
      if (!sessionIsCurrent()) {
        return;
      }

      const applied = onQueued({
        ...snapshot,

        queuedLocations: [...(snapshot.queuedLocations ?? []), command],
      });

      if (!applied) {
        return;
      }

      setPin("");

      setMessage(
        "Encrypted house location queued. Reconnect for review and upload; this is not in the database.",
      );
    } catch (error) {
      if (sessionIsCurrent()) {
        setMessage(
          error instanceof Error ? error.message : "Location was not queued.",
        );
      }
    } finally {
      submissionInProgress.current = false;

      if (sessionIsCurrent()) {
        setBusy(false);
        setPin("");
      }
    }
  }

  return (
    <section
      id="field-geotagging"
      className="field-geotagging"
      aria-label="Offline house location"
    >
      <p className="eyebrow">FIELD CAPTURE / ENCRYPTED ON THIS DEVICE</p>
      <h2>Collect house coordinates</h2>
      <p>
        Field geotagging: encrypted local capture. Upload requires a reachable
        server and an authorized staff session.
      </p>

      <details className="field-instructions">
        <summary>Capture guidance and limitations</summary>{" "}
        <p>
          Select a prepared physical housing unit. Enter known WGS84
          coordinates, request a device position or select a location on the
          local geographic map. Review the proposed location before queuing. The
          point is unverified. Existing mapped units may need conflict review
          during upload.
        </p>
      </details>

      {!snapshot.housingUnits?.length && (
        <p>No housing units were prepared for offline collection.</p>
      )}

      {snapshot.housingRevisionStatus !== "available" && (
        <p role="status">
          Current location revisions were unavailable when this copy was
          prepared. Existing mapped houses may conflict at upload.
        </p>
      )}

      <form onSubmit={(event) => void collect(event)}>
        <h3 className="field-step">1 / Select property</h3>
        <label>
          Housing unit{" "}
          <select
            required
            disabled={busy}
            value={unit}
            onChange={(event) => setUnit(event.target.value)}
          >
            <option value="">Select a house</option>

            {snapshot.housingUnits?.map((row) => (
              <option key={row.id} value={row.id}>
                {row.personId}
              </option>
            ))}
          </select>
        </label>

        {unit && (
          <aside
            className="field-property-summary"
            aria-label="Selected prepared property"
          >
            <strong>
              Property{" "}
              {snapshot.housingUnits?.find((row) => row.id === unit)?.personId}
            </strong>
            <p>Housing unit ID: {unit}</p>
            <p>
              Household references are unavailable in this prepared copy. Review
              links in the household registry while connected.
            </p>
            <p>Collection method: {collectionMethod}</p>
            <GeographicValidationStatus pending />
          </aside>
        )}
        {unit && (
          <p role="status">
            {snapshot.housingRevisionIds?.[unit]
              ? `Prepared current location revision: ${snapshot.housingRevisionIds[unit]}. The server will recheck it at upload.`
              : "No current location revision was prepared for this house. An existing or newer point may cause an upload conflict."}
          </p>
        )}

        <h3 className="field-step">2 / Capture &amp; review coordinates</h3>
        <button type="button" disabled={busy} onClick={proposeDevicePosition}>
          Propose one device position
        </button>

        {gpsStatus && <p role="status">{gpsStatus}</p>}

        <label>
          Latitude{" "}
          <input
            required
            disabled={busy}
            type="number"
            min="-90"
            max="90"
            step="any"
            value={latitude}
            onChange={(event) =>
              editCoordinate(event.target.value, setLatitude)
            }
          />
        </label>

        <label>
          Longitude{" "}
          <input
            required
            disabled={busy}
            type="number"
            min="-180"
            max="180"
            step="any"
            value={longitude}
            onChange={(event) =>
              editCoordinate(event.target.value, setLongitude)
            }
          />
        </label>

        <label>
          Location source{" "}
          <input
            required
            disabled={busy}
            maxLength={200}
            value={source}
            onChange={(event) => setSource(event.target.value)}
          />
        </label>

        <label>
          Accuracy in metres, if known{" "}
          <input
            type="number"
            disabled={busy}
            min="0"
            max="999999.99"
            step="0.01"
            value={accuracy}
            onChange={(event) => setAccuracy(event.target.value)}
          />
        </label>

        <OfflineCaptureMap
          latitude={latitude}
          longitude={longitude}
          accuracy={accuracy}
          disabled={busy}
          sessionIsCurrent={sessionIsCurrent}
          onPosition={(position) => {
            if (sessionIsCurrent()) {
              setMessage("");
              selectMapPosition(position);
            }
          }}
        />

        <h3 className="field-step">3 / Save securely for synchronization</h3>
        <p className="field-save-note">
          Encrypt this draft on this device. Upload and verification happen
          separately.
        </p>
        <label>
          Offline app PIN{" "}
          <input
            required
            disabled={busy}
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            minLength={8}
            maxLength={16}
            value={pin}
            onChange={(event) => setPin(event.target.value)}
          />
        </label>

        <button type="submit" disabled={busy || !snapshot.housingUnits?.length}>
          {busy ? "Encrypting location..." : "Queue encrypted location"}
        </button>
      </form>

      {snapshot.queuedLocations?.length ? (
        <p>{snapshot.queuedLocations.length} location(s) awaiting upload.</p>
      ) : null}

      {message && <p role="status">{message}</p>}
    </section>
  );
}

function OfflineTable({ title, rows }: { title: string; rows: RecordRow[] }) {
  return (
    <section>
      <h2>
        {title} ({rows.length})
      </h2>

      <div className="registry-table-scroll" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>Reference</th>
              <th>Name</th>
              <th>Purok</th>
              <th>Status</th>
            </tr>
          </thead>

          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{row.personId}</td>
                <td>{row.name}</td>
                <td>{row.purok}</td>
                <td>{row.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
