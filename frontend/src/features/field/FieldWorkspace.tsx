import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import axios from "axios";
import { Link } from "react-router-dom";
import { api, getSession } from "../../api";
import { OfflinePreparation } from "../../pwa/OfflineRecords";
import { uploadLocationCommand } from "../../pwa/locationCommand";
import {
  offlineSnapshotInfo,
  removeQueuedLocation,
  unlockOfflineSnapshot,
  type OfflineSnapshot,
} from "../../pwa/offlineVault";

function LocationSync() {
  const [pin, setPin] = useState("");
  const [snapshot, setSnapshot] = useState<OfflineSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const lock = () => {
      if (document.hidden) {
        setSnapshot(null);
        setPin("");
      }
    };
    document.addEventListener("visibilitychange", lock);
    const expiry = window.setInterval(() => {
      void offlineSnapshotInfo()
        .then((info) => {
          if (!info) {
            setSnapshot(null);
            setPin("");
          }
        })
        .catch(() => {
          setSnapshot(null);
          setPin("");
        });
    }, 30000);
    return () => {
      document.removeEventListener("visibilitychange", lock);
      window.clearInterval(expiry);
    };
  }, []);
  async function review() {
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
      setSnapshot(await unlockOfflineSnapshot(pin));
    } catch (error) {
      setSnapshot(null);
      setMessage(error instanceof Error ? error.message : "Queue unavailable.");
    } finally {
      setBusy(false);
    }
  }
  async function upload(operationId: string) {
    const item = snapshot?.queuedLocations?.find(
      (entry) => entry.operation_id === operationId,
    );
    if (!item) return;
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
        throw new Error("Staff access changed. Queue upload stopped.");
      const current = await unlockOfflineSnapshot(pin);
      const stored = current.queuedLocations?.find(
        (entry) => entry.operation_id === operationId,
      );
      if (!stored) throw new Error("Queued location changed. Review again.");
      await uploadLocationCommand(stored);
      await removeQueuedLocation(pin, operationId);
      setSnapshot({
        ...current,
        queuedLocations: current.queuedLocations?.filter(
          (entry) => entry.operation_id !== operationId,
        ),
      });
      setMessage(
        "Location uploaded. It remains unverified until reviewed in GIS.",
      );
    } catch (error) {
      setMessage(
        axios.isAxiosError(error) && error.response?.status === 409
          ? "Revision conflict. This location remains queued; review the current property in GIS before deciding what to do."
          : error instanceof Error
            ? error.message
            : "Upload failed. The location remains queued.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel" aria-label="Location sync">
      <h2>Location sync</h2>
      <p>
        Unlock the encrypted copy to review queued house pins. Upload one at a
        time after reconnecting; conflicts stay queued.
      </p>
      <label>
        Offline app PIN{" "}
        <input
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={pin}
          onChange={(event) => setPin(event.target.value)}
          minLength={8}
          maxLength={16}
        />
      </label>
      <button
        type="button"
        disabled={busy || pin.length < 8}
        onClick={() => void review()}
      >
        Review queued locations
      </button>
      {snapshot?.queuedLocations?.map((item) => (
        <div key={item.operation_id}>
          <p>
            House {item.housing_unit}: {item.coordinates[1]},{" "}
            {item.coordinates[0]} · {item.source} · collected{" "}
            {new Date(item.queued_at).toLocaleString()}
          </p>
          <button
            type="button"
            disabled={busy || !pin}
            onClick={() => void upload(item.operation_id)}
          >
            Upload location
          </button>
        </div>
      ))}
      {snapshot && !snapshot.queuedLocations?.length && (
        <p>No queued locations.</p>
      )}
      {message && <p role="status">{message}</p>}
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
          <h1>Field workspace</h1>
          <p>Open staff records and prepare household visits from one place.</p>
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
      <OfflinePreparation />
      <LocationSync />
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
