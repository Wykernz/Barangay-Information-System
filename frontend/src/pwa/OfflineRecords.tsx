import { useEffect, useRef, useState, type FormEvent } from "react";
import { getSession } from "../api";
import { offlinePreparationAvailable } from "./mobileAccess";
import { loadResidents } from "../features/profiling/residentApi";
import { loadHouseholds } from "../features/profiling/householdApi";
import { loadHousingUnits } from "../features/profiling/householdApi";
import { prepareLocationCommand } from "./locationCommand";
import { loadPreparedLocationRevisions } from "./offlineRevisions";
import type { RecordRow } from "../demo/catalog";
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
  const [info, setInfo] = useState<{ owner: string; expiresAt: number } | null>(
    null,
  );
  useEffect(() => {
    void offlineSnapshotInfo()
      .then(setInfo)
      .catch(() =>
        setMessage("Offline storage is unavailable on this browser."),
      );
  }, []);
  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
    try {
      const session = await getSession();
      if (!session || session.health_only)
        throw new Error("Staff registry access is required.");
      const [residents, households, housingUnits] = await Promise.all([
        loadResidents(controller.signal),
        loadHouseholds(controller.signal),
        loadHousingUnits(controller.signal).catch(() => [] as RecordRow[]),
      ]);
      const preparedRevisions = await loadPreparedLocationRevisions(
        housingUnits.map((row) => row.id),
        controller.signal,
      ).then(
        (ids) => ({ ids, status: "available" as const }),
        () => ({ ids: {}, status: "unavailable" as const }),
      );
      // Revalidate after the read; a revoked session must not create a new copy.
      const current = await getSession();
      if (
        !current ||
        current.health_only ||
        current.username !== session.username
      )
        throw new Error("Your staff session changed. Sign in again.");
      await saveOfflineSnapshot(session.username, pin, {
        residents: residents.map((row) => selectFields(row, residentFields)),
        households: households.map((row) => selectFields(row, householdFields)),
        housingUnits: housingUnits.map((row) =>
          selectFields(row, ["id", "personId"]),
        ),
        housingRevisionIds: preparedRevisions.ids,
        housingRevisionStatus: preparedRevisions.status,
      });
      setInfo(await offlineSnapshotInfo());
      setMessage(
        `Offline copy saved: ${residents.length} residents, ${households.length} households and ${housingUnits.length} housing units for location collection.${preparedRevisions.status === "unavailable" ? " Current location revisions were unavailable; mapped corrections may conflict." : ""}`,
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Offline copy could not be saved.",
      );
    } finally {
      controller.abort();
      setPin("");
      setBusy(false);
    }
  }
  async function remove() {
    await clearOfflineSnapshot();
    setInfo(null);
    setMessage("Offline copy removed from this browser.");
  }
  return (
    <section className="panel" aria-label="Offline records">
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
        <button type="button" onClick={() => void remove()}>
          Remove offline copy
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}

export function OfflineRecords() {
  const [pin, setPin] = useState("");
  const [info, setInfo] = useState<{ owner: string; expiresAt: number } | null>(
    null,
  );
  const [snapshot, setSnapshot] = useState<OfflineSnapshot | null>(null);
  const [message, setMessage] = useState("");
  const lockVersion = useRef(0);
  useEffect(() => {
    void offlineSnapshotInfo()
      .then(setInfo)
      .catch(() => setMessage("Offline storage is unavailable."));
  }, []);
  useEffect(() => {
    const checkExpiry = () => {
      if (info && Date.now() >= info.expiresAt) {
        setSnapshot(null);
        setInfo(null);
        void clearOfflineSnapshot();
        setMessage("Offline copy expired and was removed.");
      }
    };
    const visibility = () => {
      if (document.hidden) {
        lockVersion.current += 1;
        setSnapshot(null);
        setPin("");
      } else {
        checkExpiry();
      }
    };
    const expiry = setInterval(checkExpiry, 30000);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      clearInterval(expiry);
    };
  }, [info]);
  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const version = lockVersion.current;
    try {
      const opened = await unlockOfflineSnapshot(pin);
      if (document.hidden || version !== lockVersion.current)
        throw new Error("Offline copy locked while the app was backgrounded.");
      if (info && Date.now() >= info.expiresAt) {
        await clearOfflineSnapshot();
        setInfo(null);
        throw new Error("Offline copy expired and was removed.");
      }
      setSnapshot(opened);
      setMessage("");
    } catch (error) {
      setInfo(await offlineSnapshotInfo().catch(() => null));
      setSnapshot(null);
      setMessage(
        error instanceof Error ? error.message : "Offline copy unavailable.",
      );
    } finally {
      setPin("");
    }
  }
  return (
    <main className="status">
      <h1>Offline staff records</h1>
      <p>
        The barangay server is unavailable. Resident and household lists are
        read-only and may be out of date. House coordinates can be queued for
        review and upload after reconnection.
      </p>
      {!info && <p>No current offline copy is available.</p>}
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
              autoComplete="current-password"
              minLength={8}
              maxLength={16}
              value={pin}
              onChange={(event) => setPin(event.target.value)}
              required
            />
          </label>
          <button type="submit">Unlock read-only copy</button>
        </form>
      )}
      {snapshot && (
        <>
          <button type="button" onClick={() => setSnapshot(null)}>
            Lock copy
          </button>
          <OfflineTable title="Residents" rows={snapshot.residents} />
          <OfflineTable title="Households" rows={snapshot.households} />
          <OfflineLocationCapture snapshot={snapshot} onQueued={setSnapshot} />
        </>
      )}
      {message && <p role="alert">{message}</p>}
    </main>
  );
}

function OfflineLocationCapture({
  snapshot,
  onQueued,
}: {
  snapshot: OfflineSnapshot;
  onQueued: (value: OfflineSnapshot) => void;
}) {
  const [unit, setUnit] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [source, setSource] = useState("");
  const [accuracy, setAccuracy] = useState("");
  const [pin, setPin] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [gpsStatus, setGpsStatus] = useState("");
  const [collectionMethod, setCollectionMethod] = useState(
    "Offline staff coordinate entry",
  );
  const positionRequest = useRef(0);
  useEffect(() => {
    const visibility = () => {
      if (document.hidden) positionRequest.current++;
    };
    document.addEventListener("visibilitychange", visibility);
    return () => {
      positionRequest.current++;
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  function editCoordinate(value: string, change: (value: string) => void) {
    positionRequest.current++;
    change(value);
    if (collectionMethod === "Offline browser device position") {
      setCollectionMethod("Offline staff coordinate entry");
      setAccuracy("");
      if (source === "Browser device position") setSource("");
      setGpsStatus(
        "Coordinates changed manually. Enter their source before queuing.",
      );
    }
  }
  function proposeDevicePosition() {
    if (!window.isSecureContext || !navigator.geolocation) {
      setGpsStatus(
        "Device location needs a trusted HTTPS connection and browser geolocation support.",
      );
      return;
    }
    const request = ++positionRequest.current;
    setGpsStatus("Requesting one device position...");
    try {
      navigator.geolocation.getCurrentPosition(
        (value) => {
          if (request !== positionRequest.current || document.hidden) return;
          const {
            latitude: lat,
            longitude: lon,
            accuracy: metres,
          } = value.coords;
          if (
            ![lat, lon, metres].every(Number.isFinite) ||
            Math.abs(lat) > 90 ||
            Math.abs(lon) > 180 ||
            metres < 0 ||
            metres > 999999.99
          ) {
            setGpsStatus(
              "Device position was invalid. No coordinates were changed.",
            );
            return;
          }
          setLatitude(lat.toFixed(6));
          setLongitude(lon.toFixed(6));
          setAccuracy(metres.toFixed(2));
          setSource("Browser device position");
          setCollectionMethod("Offline browser device position");
          setGpsStatus(
            `Device estimate proposed with browser-reported accuracy ±${Math.round(metres)} m. Review the exact house and queue explicitly.`,
          );
        },
        (failure) => {
          if (request !== positionRequest.current || document.hidden) return;
          setGpsStatus(
            failure.code === 1
              ? "Location permission was denied. Enter known coordinates manually."
              : "Device position timed out or failed. Retry or enter known coordinates manually.",
          );
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
      );
    } catch {
      if (request === positionRequest.current)
        setGpsStatus(
          "Device location could not start. Enter known coordinates manually.",
        );
    }
  }
  async function collect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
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
      onQueued({
        ...snapshot,
        queuedLocations: [...(snapshot.queuedLocations ?? []), command],
      });
      setPin("");
      setMessage(
        "Encrypted house location queued. Reconnect for review and upload; this is not in the database.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Location was not queued.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="Offline house location">
      <h2>Collect house coordinates</h2>
      <p>
        Select a prepared physical housing unit and enter its known WGS84
        coordinates. The point is unverified. Existing mapped units may need
        conflict review during upload.
      </p>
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
        <button type="button" disabled={busy} onClick={proposeDevicePosition}>
          Propose one device position
        </button>
        {gpsStatus && <p role="status">{gpsStatus}</p>}
        <label>
          Housing unit{" "}
          <select
            required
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
          <p role="status">
            {snapshot.housingRevisionIds?.[unit]
              ? `Prepared current location revision: ${snapshot.housingRevisionIds[unit]}. The server will recheck it at upload.`
              : "No current location revision was prepared for this house. An existing or newer point may cause an upload conflict."}
          </p>
        )}
        <label>
          Latitude{" "}
          <input
            required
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
            maxLength={200}
            value={source}
            onChange={(event) => setSource(event.target.value)}
          />
        </label>
        <label>
          Accuracy in metres, if known{" "}
          <input
            type="number"
            min="0"
            max="999999.99"
            step="0.01"
            value={accuracy}
            onChange={(event) => setAccuracy(event.target.value)}
          />
        </label>
        <label>
          Offline app PIN{" "}
          <input
            required
            type="password"
            inputMode="numeric"
            autoComplete="off"
            minLength={8}
            maxLength={16}
            value={pin}
            onChange={(event) => setPin(event.target.value)}
          />
        </label>
        <button disabled={busy || !snapshot.housingUnits?.length}>
          Queue encrypted location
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
