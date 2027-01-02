import { useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import axios from "axios";
import { api } from "../api";
import { formatRateLimitMessage, getRateLimitWaitSeconds } from "../rateLimit";

type AppointmentSummary = {
  total: number;
  scheduled: number;
  approved: number;
  completed: number;
  cancelled: number;
  rejected: number;
  no_show: number;
};

type CaseSummary = {
  total: number;
  open: number;
  resolved: number;
  withdrawn: number;
  referred: number;
  closed: number;
};

type Overview = {
  as_of: string;
  registered_persons: number;
  verified_residents: number;
  active_households: number;
  registered_families?: number | null;
  housing_units: number;
  occupied_units: number;
  mapped_units: number | null;
  appointments_summary?: AppointmentSummary | null;
  cases_summary?: CaseSummary | null;
};

function exportError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    if (status === 401)
      return "Your session expired. Sign in again before exporting summary counts.";
    if (status === 403)
      return "Your account is not permitted to export operational summary reports.";
    if (status === 429)
      return formatRateLimitMessage(getRateLimitWaitSeconds(error), "registry");
  }
  return "The summary export could not be completed. Please retry.";
}

export default function Reports() {
  const [notice, setNotice] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportFailure, setExportFailure] = useState("");

  const query = useQuery({
    queryKey: ["report-overview"],
    queryFn: async ({ signal }) =>
      (await api.get<Overview>("overview/", { signal })).data,
    retry: false,
  });

  const data = query.isError ? undefined : query.data;
  const appointments = data?.appointments_summary ?? null;
  const cases = data?.cases_summary ?? null;

  const metrics: [string, number | string][] = data
    ? [
        ["Registered persons", data.registered_persons],
        ["Verified residents", data.verified_residents],
        ["Active households", data.active_households],
        ["Registered families", data.registered_families ?? "Unavailable"],
        ["Active housing units", data.housing_units],
        ["Occupied housing units", data.occupied_units],
        [
          "Housing units with recorded locations",
          data.mapped_units ?? "Unavailable",
        ],
        [
          "Appointments (total)",
          appointments ? appointments.total : "Unavailable",
        ],
        [
          "Appointments (active scheduled/approved)",
          appointments
            ? appointments.scheduled + appointments.approved
            : "Unavailable",
        ],
        ["Complaints & cases (total)", cases ? cases.total : "Unavailable"],
        ["Complaints & cases (open)", cases ? cases.open : "Unavailable"],
      ]
    : [];

  async function download() {
    if (!data || exporting) return;
    setNotice("");
    setExportFailure("");
    setExporting(true);
    try {
      await api.get("auth/csrf/");
      const response = await api.post<Blob>(
        "reports/summary-export/",
        {},
        { responseType: "blob" },
      );
      const blob =
        response.data instanceof Blob
          ? response.data
          : new Blob([response.data], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "payahan-bims-operational-summary.csv";
      link.click();
      URL.revokeObjectURL(url);
      setNotice(
        "Server-audited aggregate summary downloaded. No personal details were exported.",
      );
    } catch (error) {
      setExportFailure(exportError(error));
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">MANAGEMENT / REPORTING</p>
          <h1>Reports &amp; summaries</h1>
          <p className="muted">
            Review aggregate counts from authorized database records.
          </p>
          {data && (
            <p className="muted">
              Reporting date:{" "}
              {new Date(`${data.as_of}T00:00:00`).toLocaleDateString("en-PH", {
                dateStyle: "long",
              })}
            </p>
          )}
        </div>
        <div className="report-actions">
          <button
            type="button"
            className="secondary"
            onClick={() => query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw size={16} aria-hidden="true" /> Refresh
          </button>
          <button
            type="button"
            onClick={() => void download()}
            disabled={!data || exporting}
          >
            <Download size={16} aria-hidden="true" />{" "}
            {exporting ? "Exporting…" : "Download summary CSV"}
          </button>
        </div>
      </div>
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {exportFailure && (
        <p role="alert" className="error">
          {exportFailure}
        </p>
      )}
      {query.isPending && <p role="status">Loading database report…</p>}
      {query.isError && (
        <div className="panel" role="alert">
          <strong>Report unavailable</strong>
          <p>
            Database totals could not be loaded. Check registry permissions and
            connection, then retry.
          </p>
          <button type="button" onClick={() => query.refetch()}>
            Retry
          </button>
        </div>
      )}
      {data && (
        <section className="panel">
          <h2>Operational summary</h2>
          {metrics.map(([label, value]) => (
            <div className="quality-row" key={label}>
              <span>{label}</span>
              <strong>
                {typeof value === "number"
                  ? value.toLocaleString("en-PH")
                  : value}
              </strong>
            </div>
          ))}
          <p className="muted">
            Counts use the current overview endpoint and downloads are recorded
            in the server audit log. Recorded locations may be unverified or
            rejected; use the property map for usable-location coverage.
            Appointments and restricted case totals appear only when explicitly
            authorized. No 4Ps or detailed personal exports are included.
          </p>
        </section>
      )}
    </>
  );
}
