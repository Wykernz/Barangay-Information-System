import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  House,
  MapPinned,
  Plus,
  Search,
  UsersRound,
} from "lucide-react";
import { Link, useParams } from "react-router-dom";
import {
  gisApi,
  householdMapUrl,
  householdUrl,
  householdLocationLabel,
  householdLocationStatus,
  type MapHousehold,
} from "./api";
import HouseNumberEditor from "./HouseNumberEditor";
import Directions from "./Directions";
import { api } from "../../api";

type HouseholdSummary = {
  active_households: number;
  current_members: number;
  member_counts: Record<string, number>;
};

export function DatabaseHouseholdDirectory() {
  const [rows, setRows] = useState<MapHousehold[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [location, setLocation] = useState("all");
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [nextPage, setNextPage] = useState<string | null>(null);
  const [previousPage, setPreviousPage] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [summary, setSummary] = useState<HouseholdSummary | null>(null);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    gisApi
      .householdPage(page)
      .then((value) => {
        if (active) {
          setRows(value.results);
          setTotalCount(value.count);
          setNextPage(value.next);
          setPreviousPage(value.previous);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setLoading(false);
          setError(
            "Database household locations are unavailable or access is not assigned.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [page, refresh]);
  useEffect(() => {
    let active = true;
    async function loadSummary() {
      let pageNumber = 1;
      let activeHouseholds = 0;
      let members = 0;
      const memberCounts: Record<string, number> = {};
      while (true) {
        const { data } = await api.get<{
          results: {
            id: string;
            is_active: boolean;
            active_member_count: number;
          }[];
          next: string | null;
        }>("households/", { params: { page: pageNumber } });
        for (const household of data.results) {
          memberCounts[household.id] = household.active_member_count;
          if (!household.is_active) continue;
          activeHouseholds += 1;
          members += household.active_member_count;
        }
        if (!data.next) break;
        pageNumber += 1;
      }
      if (active)
        setSummary({
          active_households: activeHouseholds,
          current_members: members,
          member_counts: memberCounts,
        });
    }
    loadSummary().catch(() => {
      if (active) setSummary(null);
    });
    return () => {
      active = false;
    };
  }, [refresh]);
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((row) => {
      const locationStatus = householdLocationStatus(row);
      return (
        (status === "all" || row.is_active === (status === "active")) &&
        (location === "all" ||
          locationStatus === location ||
          (location === "unmapped" &&
            ["unmapped", "rejected"].includes(locationStatus))) &&
        [
          row.label,
          row.reference,
          row.housing_unit,
          row.housing_label,
          row.house_number,
          householdLocationLabel(row),
          row.location?.source,
          row.location?.latitude,
          row.location?.longitude,
        ].some((value) =>
          String(value ?? "")
            .toLowerCase()
            .includes(needle),
        )
      );
    });
  }, [rows, search, status, location]);
  return (
    <section
      className="household-registry"
      aria-label="Database household registry"
    >
      <div className="household-stat-grid">
        <div>
          <House size={19} />
          <span>Total households</span>
          <strong>{loading || error ? "—" : totalCount}</strong>
        </div>
        <div>
          <UsersRound size={19} />
          <span>Active households</span>
          <strong>{summary?.active_households ?? "—"}</strong>
        </div>
        <div>
          <House size={19} />
          <span>Current household members</span>
          <strong>{summary?.current_members ?? "—"}</strong>
        </div>
        <div>
          <MapPinned size={19} />
          <span>Households with multiple families</span>
          <strong>Unavailable</strong>
          <small>Family records are not connected</small>
        </div>
      </div>
      <section className="panel household-directory-panel">
        <div className="household-directory-heading">
          <div>
            <h2>Household registry</h2>
            <p>Database records and current housing assignments</p>
          </div>
          <span>{loading || error ? "—" : `${totalCount} records`}</span>
        </div>
        <div className="household-create-action">
          <button
            type="button"
            onClick={() => setCreateOpen((value) => !value)}
          >
            <Plus size={16} /> Add household
          </button>
        </div>
        {createOpen && (
          <CreateHousehold
            onCancel={() => setCreateOpen(false)}
            onCreated={() => {
              setCreateOpen(false);
              setPage(1);
              setRefresh((value) => value + 1);
            }}
          />
        )}
        <div className="household-filter-bar">
          <label className="household-search">
            <span>Search households</span>
            <div>
              <Search size={16} aria-hidden="true" />
              <input
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
                placeholder="Household, reference, housing unit, house number, or location"
              />
            </div>
          </label>
          <label>
            Household status
            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
          <label>
            Housing location
            <select
              value={location}
              onChange={(event) => {
                setLocation(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">All locations</option>
              <option value="mapped">Mapped</option>
              <option value="unmapped">Unmapped or rejected</option>
              <option value="invalid">Invalid locations</option>
              <option value="conflict">Location conflicts</option>
              <option value="assignment-conflict">Assignment conflicts</option>
            </select>
          </label>
        </div>
        {error && (
          <p role="alert" className="notice">
            {error}
          </p>
        )}
        {!loading && !error && (
          <p className="household-filter-note">
            Search and filters apply to this server page. Use pagination to
            browse the full registry.
          </p>
        )}
        {loading && <p role="status">Loading database households…</p>}
        {!loading && !error && !rows.length && (
          <div className="household-empty">
            <House size={25} />
            <strong>No database households yet</strong>
            <span>
              Households registered by authorized staff will appear here.
            </span>
          </div>
        )}
        {!loading && !error && rows.length > 0 && !filtered.length && (
          <p className="household-empty">No households match these filters.</p>
        )}
        {rows.length > 0 && (
          <div className="household-table-scroll">
            <table>
              <caption className="sr-only">
                Database household registry, page {page}
              </caption>
              <thead>
                <tr>
                  <th>Household</th>
                  <th>Household head</th>
                  <th>Purok</th>
                  <th>Members</th>
                  <th>Families</th>
                  <th>Housing unit</th>
                  <th>Status</th>
                  <th>Location</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link to={householdUrl(row.id)}>{row.reference}</Link>
                      <small>{row.label}</small>
                    </td>
                    <td>Not available</td>
                    <td>Not recorded</td>
                    <td>{summary?.member_counts[row.id] ?? "—"}</td>
                    <td>Not available</td>
                    <td>
                      {row.housing_label ?? "Not assigned"}
                      {row.house_number && (
                        <small>House {row.house_number}</small>
                      )}
                    </td>
                    <td>
                      <span
                        className={`household-status ${row.is_active ? "is-active" : ""}`}
                      >
                        {row.is_active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td>
                      {householdLocationLabel(row)}
                    </td>
                    <td>
                      <div className="household-row-actions">
                        <Link to={householdUrl(row.id)}>View</Link>
                        <Link to={householdMapUrl(row.id)}>Map</Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(nextPage || previousPage) && (
          <nav
            className="household-pagination"
            aria-label="Household registry pages"
          >
            <button
              className="secondary"
              disabled={!previousPage || loading}
              onClick={() => setPage((value) => value - 1)}
            >
              Previous
            </button>
            <span>
              Page {page}
              {totalCount ? ` · ${totalCount} total` : ""}
            </span>
            <button
              className="secondary"
              disabled={!nextPage || loading}
              onClick={() => setPage((value) => value + 1)}
            >
              Next
            </button>
          </nav>
        )}
      </section>
    </section>
  );
}

function CreateHousehold({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: () => void;
}) {
  const [label, setLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await api.get("auth/csrf/");
      await api.post("households/", { label: label.trim(), is_active: true });
      onCreated();
    } catch (failure) {
      const status = (failure as { response?: { status?: number } }).response
        ?.status;
      setError(
        status === 403
          ? "You do not have permission to create households."
          : status === 400
            ? "Check the household name and try again."
            : "The household was not saved. Check your connection and try again.",
      );
      setSaving(false);
    }
  }
  return (
    <form className="panel household-create-form" onSubmit={submit}>
      <div>
        <h3>Register a household</h3>
        <p>
          The system creates a reference. Household members and housing
          occupancy are managed separately.
        </p>
      </div>
      <label>
        Household name or label
        <input
          required
          maxLength={150}
          value={label}
          onChange={(event) => setLabel(event.target.value)}
        />
      </label>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      <div className="housing-form-actions">
        <button
          type="button"
          className="secondary"
          onClick={onCancel}
          disabled={saving}
        >
          Cancel
        </button>
        <button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save household"}
        </button>
      </div>
    </form>
  );
}

export function DatabaseHouseholdDetail() {
  const { id = "" } = useParams();
  const [row, setRow] = useState<MapHousehold | null>(null);
  const [canNumber, setCanNumber] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setRow(null);
    setError("");
    gisApi
      .config()
      .then((config) => {
        if (active) setCanNumber(!!config.can_number_houses);
      })
      .catch(() => {
        if (active) setCanNumber(false);
      });
    gisApi
      .household(id)
      .then((value) => {
        if (active) setRow(value);
      })
      .catch(() => {
        if (active)
          setError("Household unavailable. Check your access and connection.");
      });
    return () => {
      active = false;
    };
  }, [id]);
  return (
    <>
      <div className="household-detail-heading">
        <Link to="/households">
          <ArrowLeft size={16} aria-hidden="true" /> Back to households
        </Link>
        <span>COMMUNITY RECORDS / HOUSEHOLDS</span>
      </div>
      <div className="household-detail-title">
        <div>
          <p className="eyebrow">HOUSEHOLD PROFILE</p>
          <h1>{row?.label ?? "Household information"}</h1>
          <p>Household, housing assignment, and location summary.</p>
        </div>
        {row && (
          <span
            className={`household-status ${row.is_active ? "is-active" : ""}`}
          >
            {row.is_active ? "Active" : "Inactive"}
          </span>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {!error && !row && <p role="status">Loading household…</p>}
      {row && (
        <div className="household-detail-content">
          <section className="household-detail-summary">
            <div className="household-detail-icon">
              <House size={29} aria-hidden="true" />
            </div>
            <div>
              <span>Household reference</span>
              <strong>{row.reference}</strong>
              <small>Database record</small>
            </div>
            <div className="household-summary-actions">
              <Link className="button-link" to={householdMapUrl(row.id)}>
                <MapPinned size={16} aria-hidden="true" /> Go to map
              </Link>
            </div>
          </section>
          <section className="household-detail-card">
            <h2>
              <Building2 size={19} aria-hidden="true" /> Housing information
            </h2>
            <dl className="household-detail-grid">
              <div>
                <dt>Housing unit</dt>
                <dd>{row.housing_label ?? "Not assigned"}</dd>
              </div>
              <div>
                <dt>House number</dt>
                <dd>{row.house_number || "Not numbered"}</dd>
              </div>
              <div>
                <dt>Household status</dt>
                <dd>{row.is_active ? "Active" : "Inactive"}</dd>
              </div>
              <div>
                <dt>Current housing assignments</dt>
                <dd>
                  {row.occupancy_conflict
                    ? "Multiple assignments — review required"
                    : row.housing_unit
                      ? "One linked unit"
                      : "No unit assigned"}
                </dd>
              </div>
            </dl>
            {row.occupancy_conflict && (
              <p role="alert" className="notice">
                Multiple current housing assignments need review. The map will
                not choose one automatically.
              </p>
            )}
            {canNumber && row.housing_unit ? (
              <HouseNumberEditor
                key={row.housing_unit}
                unitId={row.housing_unit}
                number={row.house_number ?? ""}
                onSaved={(number) =>
                  setRow((current) =>
                    current ? { ...current, house_number: number } : current,
                  )
                }
              />
            ) : (
              <p>House number assignment requires housing unit edit access.</p>
            )}
          </section>
          <section className="household-detail-card">
            <h2>
              <MapPinned size={19} aria-hidden="true" /> GIS location
            </h2>
            <div className="household-location-info">
              <div>
                <span>Location status</span>
                <strong>
                  {householdLocationLabel(row)}
                </strong>
              </div>
              {row.location && !row.location_conflict && (
                <>
                  <div>
                    <span>Coordinates</span>
                    <strong>
                      {row.location.latitude.toFixed(6)},{" "}
                      {row.location.longitude.toFixed(6)}
                    </strong>
                  </div>
                  <div>
                    <span>Verification</span>
                    <strong>{row.location.verification_status}</strong>
                  </div>
                  <div>
                    <span>Source</span>
                    <strong>{row.location.source}</strong>
                  </div>
                </>
              )}
            </div>
            {row.location_conflict && (
              <p role="alert" className="notice">
                Multiple current location revisions require review.
                Coordinates cannot be selected automatically.
              </p>
            )}
            <div className="household-detail-actions">
              <Link className="button-link" to={householdMapUrl(row.id)}>
                <MapPinned size={16} aria-hidden="true" />{" "}
                {row.location ? "View on map" : "View location on map"}
              </Link>
              <Directions
                location={row.location_conflict ? null : row.location}
              />
            </div>
          </section>
          <section className="household-detail-card">
            <h2>
              <UsersRound size={19} aria-hidden="true" /> Household composition
            </h2>
            <p>
              Member and family details are not included in the current
              household directory API.
            </p>
            <div className="household-unavailable-grid">
              <div>
                <span>Household head</span>
                <strong>Unavailable</strong>
              </div>
              <div>
                <span>Members</span>
                <strong>Unavailable</strong>
              </div>
              <div>
                <span>Families</span>
                <strong>Unavailable</strong>
              </div>
              <div>
                <span>Purok</span>
                <strong>Not recorded</strong>
              </div>
            </div>
            <Link to="/households">
              Return to household registry{" "}
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </section>
        </div>
      )}
    </>
  );
}
