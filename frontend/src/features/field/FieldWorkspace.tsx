import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { OfflinePreparation } from "../../pwa/OfflineRecords";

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
          property draft. Staff must review and explicitly save it. Offline
          survey collection and synchronization are not enabled yet. No
          pending-operation queue is available.
        </p>
      </details>
      <OfflinePreparation />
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
