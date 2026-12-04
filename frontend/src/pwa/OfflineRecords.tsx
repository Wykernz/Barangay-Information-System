import { useEffect, useRef, useState, type FormEvent } from "react";
import { getSession } from "../api";
import { offlinePreparationAvailable } from "./mobileAccess";
import { loadResidents } from "../features/profiling/residentApi";
import { loadHouseholds } from "../features/profiling/householdApi";
import type { RecordRow } from "../demo/catalog";
import {
  clearOfflineSnapshot,
  offlineSnapshotInfo,
  saveOfflineSnapshot,
  unlockOfflineSnapshot,
  validOfflinePin,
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
      const [residents, households] = await Promise.all([
        loadResidents(controller.signal),
        loadHouseholds(controller.signal),
      ]);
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
      });
      setInfo(await offlineSnapshotInfo());
      setMessage(
        `Offline read-only copy saved: ${residents.length} residents and ${households.length} households.`,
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
        health records, map points, or edits are stored.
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
        The barangay server is unavailable. This copy is read-only and may be
        out of date. Reconnect to check your staff access before any changes.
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
        </>
      )}
      {message && <p role="alert">{message}</p>}
    </main>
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
