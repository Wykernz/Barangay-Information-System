import axios from "axios";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Building2,
  House,
  MapPinned,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../api";
import "./dashboard.css";

type Overview = {
  as_of: string;
  registered_persons: number;
  verified_residents: number;
  active_households: number;
  registered_families?: number | null;
  housing_units: number;
  occupied_units: number;
  mapped_units: number | null;
  appointments_summary?: {
    total: number;
    scheduled: number;
    approved: number;
    completed: number;
    cancelled: number;
    rejected: number;
    no_show: number;
  } | null;
  cases_summary?: {
    total: number;
    open: number;
    resolved: number;
    withdrawn: number;
    referred: number;
    closed: number;
  } | null;
  age_groups: Record<string, number>;
  household_sizes?: Record<string, number>;
  water_sources?: Record<string, number>;
  sanitation?: Record<string, number>;
  data_quality?: Record<string, number>;
  residency: Record<string, number>;
  sex: Record<string, number>;
};
type RecentAudit = {
  id: string;
  occurred_at: string;
  actor_username: string | null;
  action: string;
  target_type: string;
  target_id: string;
};
type AuditPage = { results: RecentAudit[] };

function overviewFailure(error: unknown): string {
  if (!axios.isAxiosError(error))
    return "The overview could not be loaded. Refresh the page or contact your system administrator.";
  if (!error.response)
    return "The BIMS API could not be reached. Check that the backend is running and your connection is available.";
  if (error.response.status === 401)
    return "Your staff session has expired. Sign in again to load the overview.";
  if (error.response.status === 403)
    return "This account does not have permission to view resident, household, and housing summaries. Sign in with a Barangay Administrator account or ask an administrator to review the account role.";
  if (error.response.status === 404)
    return "This Django server does not have the overview API route. Restart it from the current Barangay-Information-System checkout; if this is a hosted deployment, deploy the matching backend version.";
  if (error.response.status >= 500)
    return `The BIMS server returned an error while loading the overview (HTTP ${error.response.status}). Ask the system administrator to check the backend logs.`;
  return `The overview request failed (HTTP ${error.response.status}). Refresh the page or contact your system administrator.`;
}

function Distribution({
  title,
  values,
}: {
  title: string;
  values?: Record<string, number>;
}) {
  const entries = Object.entries(values ?? {});
  const total = entries.reduce((sum, [, value]) => sum + value, 0);
  return (
    <section className="overview-panel" aria-label={title}>
      <h2>{title}</h2>
      {!entries.length && (
        <p className="muted" role="status">
          This analytics group is unavailable from the current backend version.
        </p>
      )}
      <div className="overview-bars">
        {entries.map(([label, count]) => (
          <div className="overview-bar" key={label}>
            <div>
              <span>{label}</span>
              <strong>{count}</strong>
            </div>
            <div className="overview-track" aria-hidden="true">
              <span
                style={{ width: `${total ? (count / total) * 100 : 0}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

type OverviewSection =
  | "Summary"
  | "Demographics"
  | "Living conditions"
  | "Data quality"
  | "Activity";

const overviewSections: OverviewSection[] = [
  "Summary",
  "Demographics",
  "Living conditions",
  "Data quality",
  "Activity",
];

function readableAuditAction(action: string): string {
  const parts = action.split(".");
  const operation = parts[parts.length - 1];
  const entity = parts[parts.length - 2];

  const entities: Record<string, string> = {
    resident: "Resident record",
    household: "Household record",
    family: "Family record",
    housingunit: "Housing unit",
    housinglocation: "Property location",
    householdmembership: "Household membership",
    householdoccupancy: "Household occupancy",
    formdefinition: "Form definition",
  };

  const operations: Record<string, string> = {
    create: "created",
    created: "created",
    update: "updated",
    updated: "updated",
    delete: "deleted",
    deleted: "deleted",
    archive: "archived",
    restore: "restored",
    verify: "verified",
  };

  if (entity && entities[entity] && operations[operation]) {
    return `${entities[entity]} ${operations[operation]}`;
  }

  return action
    .replace(/[._-]+/g, " ")
    .replace(/^./, (value) => value.toUpperCase());
}

export default function Dashboard() {
  const [section, setSection] = useState<OverviewSection>("Summary");
  const query = useQuery({
    queryKey: ["staff-overview"],
    queryFn: async () => (await api.get<Overview>("overview/")).data,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const activity = useQuery({
    queryKey: ["recent-audit-events"],
    queryFn: async () =>
      (await api.get<AuditPage>("audit/events/", { params: { page: 1 } })).data,
    retry: false,
  });
  const data = query.data;
  const stats = data
    ? [
        {
          label: "Registered persons",
          value: data.registered_persons,
          to: "/residents",
          icon: Users,
          note: "Active profiles",
        },
        {
          label: "Verified residents",
          value: data.verified_residents,
          to: "/residents",
          icon: ShieldCheck,
          note: "Verified resident classification",
        },
        {
          label: "Active households",
          value: data.active_households,
          to: "/households",
          icon: House,
          note: "Active household records",
        },
        {
          label: "Housing units",
          value: data.housing_units,
          to: "/housing",
          icon: Building2,
          note: "Active housing units",
        },
      ]
    : [];
  return (
    <div className="community-overview">
      <nav className="overview-breadcrumb" aria-label="Breadcrumb">
        <span>Workspace</span>
        <ArrowRight size={13} aria-hidden="true" />
        <span aria-current="page">Overview</span>
      </nav>
      <div className="overview-header">
        <div>
          <p className="eyebrow">BARANGAY PAYAHAN</p>
          <h1>Community Overview</h1>
          <p className="muted">
            Community demographics, household records, housing, and social
            assistance monitoring.
          </p>
          <p className="overview-date">
            {data
              ? `Reporting date: ${new Date(`${data.as_of}T00:00:00`).toLocaleDateString("en-PH", { dateStyle: "long" })}`
              : "Database summary"}
          </p>
        </div>
        <div className="overview-header-actions">
          <button
            className="secondary"
            onClick={() => query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw size={16} aria-hidden="true" />{" "}
            {query.isFetching ? "Refreshing…" : "Refresh"}
          </button>
          <Link className="button-link" to="/residents">
            <UserPlus size={16} aria-hidden="true" /> Register resident
          </Link>
        </div>
      </div>
      {query.isPending && (
        <p className="overview-state" role="status">
          Loading database summary…
        </p>
      )}
      {query.isError && (
        <div className="overview-state" role="alert">
          <strong>Summary unavailable</strong>
          <p>{overviewFailure(query.error)}</p>
          <button onClick={() => query.refetch()}>Retry</button>
        </div>
      )}
      <nav className="overview-section-nav" aria-label="Overview sections">
        {overviewSections.map((item) => (
          <button
            type="button"
            key={item}
            aria-pressed={section === item}
            onClick={() => setSection(item)}
          >
            {item}
          </button>
        ))}
      </nav>
      {data && (
        <>
          <section
            aria-label="Primary statistics"
            className="overview-stat-grid"
          >
            {stats.map(({ label, value, to, icon: Icon, note }) => (
              <Link className="overview-stat" to={to} key={label}>
                <Icon size={22} aria-hidden="true" />
                <span>{label}</span>
                <strong>{value.toLocaleString("en-PH")}</strong>
                <small>{note}</small>
              </Link>
            ))}
            {data.registered_families == null ? (
              <div className="overview-stat unavailable">
                <Users size={22} aria-hidden="true" />
                <span>Registered families</span>
                <strong>—</strong>
                <small>Family count unavailable for this account</small>
              </div>
            ) : (
              <Link className="overview-stat" to="/families">
                <Users size={22} aria-hidden="true" />
                <span>Registered families</span>
                <strong>
                  {data.registered_families.toLocaleString("en-PH")}
                </strong>
                <small>Active families in active households</small>
              </Link>
            )}
            <Link className="overview-stat" to="/gis/properties">
              <MapPinned size={22} aria-hidden="true" />
              <span>Units with recorded locations</span>
              <strong>
                {data.mapped_units == null
                  ? "—"
                  : data.mapped_units.toLocaleString("en-PH")}
              </strong>
              <small>
                {data.mapped_units == null
                  ? "Location count unavailable"
                  : "Includes locations awaiting verification"}
              </small>
            </Link>
          </section>
          {section === "Summary" && (
            <section className="overview-panel overview-actions">
              <h2>Quick actions</h2>
              <div>
                <Link to="/residents">Register resident</Link>
                <Link to="/households">Add household</Link>
                <Link to="/families">Family registry</Link>
                <Link to="/housing">Add housing unit</Link>
                <Link to="/gis/properties">
                  <MapPinned size={16} aria-hidden="true" /> Property map
                </Link>
                <Link to="/social-assistance">Social assistance setup</Link>
                <Link to="/forms">Barangay forms</Link>
                <Link to="/reports">Reports</Link>
              </div>
            </section>
          )}
          {section === "Summary" && (
            <div className="overview-analytics">
              <section className="overview-panel">
                <h2>Housing overview</h2>
                <dl className="overview-housing">
                  <div>
                    <dt>Active units</dt>
                    <dd>{data.housing_units}</dd>
                  </div>
                  <div>
                    <dt>Units with current occupancy</dt>
                    <dd>{data.occupied_units}</dd>
                  </div>
                  <div>
                    <dt>Units with recorded locations</dt>
                    <dd>{data.mapped_units ?? "Unavailable"}</dd>
                  </div>
                </dl>
                <p className="muted">
                  Recorded locations may be unverified or rejected. Review
                  usable-location coverage in the property map.
                </p>
                <Link to="/gis/properties">
                  View housing map <ArrowRight size={15} aria-hidden="true" />
                </Link>
              </section>
              <Distribution
                title="Residency classification"
                values={data.residency}
              />
            </div>
          )}
          {section === "Demographics" && (
            <div className="overview-analytics">
              <Distribution
                title="Population by age group"
                values={data.age_groups}
              />
              <Distribution
                title="Residency classification"
                values={data.residency}
              />
              <Distribution title="Sex distribution" values={data.sex} />
              <Distribution
                title="Household-size distribution"
                values={data.household_sizes}
              />
            </div>
          )}
          {section === "Living conditions" && (
            <div className="overview-analytics">
              <section className="overview-panel">
                <h2>Housing overview</h2>
                <dl className="overview-housing">
                  <div>
                    <dt>Active units</dt>
                    <dd>{data.housing_units}</dd>
                  </div>
                  <div>
                    <dt>Units with current occupancy</dt>
                    <dd>{data.occupied_units}</dd>
                  </div>
                  <div>
                    <dt>Units with recorded locations</dt>
                    <dd>{data.mapped_units ?? "Unavailable"}</dd>
                  </div>
                </dl>
                <p className="muted">
                  Recorded locations may be unverified or rejected. Review
                  usable-location coverage in the property map.
                </p>
                <Link to="/gis/properties">
                  View housing map <ArrowRight size={15} aria-hidden="true" />
                </Link>
              </section>
              <Distribution
                title="Household water sources"
                values={data.water_sources}
              />
              <Distribution
                title="Household sanitation"
                values={data.sanitation}
              />
            </div>
          )}
          {section === "Data quality" && (
            <div className="overview-analytics">
              <Distribution
                title="Missing and unverified data"
                values={data.data_quality}
              />
              <section className="overview-panel">
                <h2>Review community records</h2>
                <p className="muted">
                  Review incomplete records and recorded property locations
                  before treating them as verified information.
                </p>
                <div className="overview-review-links">
                  <Link to="/residents">Resident records</Link>
                  <Link to="/households">Household records</Link>
                  <Link to="/gis/properties">Property locations</Link>
                </div>
              </section>
            </div>
          )}
        </>
      )}
      {section === "Summary" && (
        <div className="overview-analytics">
          <section className="overview-panel">
            <h2>Social protection</h2>
            <p className="muted">
              4Ps totals will appear when verified beneficiary records and
              permissions are available. No household is classified from missing
              data.
            </p>
            <Link to="/social-assistance">
              Open Social Assistance setup <ArrowRight size={15} />
            </Link>
          </section>
          <section className="overview-panel">
            <h2>Recent activity</h2>
            {activity.isPending && (
              <p className="muted" role="status">
                Loading activity…
              </p>
            )}
            {activity.isError && (
              <p className="muted">
                Activity is unavailable for this account or the audit feed could
                not be reached.
              </p>
            )}
            {activity.data && !activity.data.results.length && (
              <p className="muted">
                No database audit events are recorded yet.
              </p>
            )}
            {activity.data?.results.slice(0, 5).map((event) => (
              <div className="overview-activity-row" key={event.id}>
                <div>
                  <strong>{readableAuditAction(event.action)}</strong>
                  <small>{event.target_type.replace(/[._]/g, " ")}</small>
                </div>
                <span>
                  {event.actor_username ?? "System"}
                  <small>
                    {new Date(event.occurred_at).toLocaleString("en-PH", {
                      timeZone: "Asia/Manila",
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </small>
                </span>
              </div>
            ))}
            {activity.data?.results.length ? (
              <Link to="/audit">
                View activity log <ArrowRight size={15} />
              </Link>
            ) : null}
          </section>
        </div>
      )}
      {section === "Activity" && (
        <div className="overview-analytics overview-activity-page">
          <section className="overview-panel">
            <h2>Recent activity</h2>
            {activity.isPending && (
              <p className="muted" role="status">
                Loading activity…
              </p>
            )}
            {activity.isError && (
              <p className="muted">
                Activity is unavailable for this account or the audit feed could
                not be reached.
              </p>
            )}
            {activity.data && !activity.data.results.length && (
              <p className="muted">
                No database audit events are recorded yet.
              </p>
            )}
            {activity.data?.results.slice(0, 5).map((event) => (
              <div className="overview-activity-row" key={event.id}>
                <div>
                  <strong>{readableAuditAction(event.action)}</strong>
                  <small>{event.target_type.replace(/[._]/g, " ")}</small>
                </div>
                <span>
                  {event.actor_username ?? "System"}
                  <small>
                    {new Date(event.occurred_at).toLocaleString("en-PH", {
                      timeZone: "Asia/Manila",
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </small>
                </span>
              </div>
            ))}
            {activity.data?.results.length ? (
              <Link to="/audit">
                View activity log <ArrowRight size={15} />
              </Link>
            ) : null}
          </section>
        </div>
      )}
    </div>
  );
}
