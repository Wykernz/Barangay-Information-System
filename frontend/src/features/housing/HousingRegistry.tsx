import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  MapPinned,
  Plus,
  Search,
} from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../../api";
import { householdMapUrl, householdUrl, type MapHousehold } from "../gis/api";
import { propertyMapUrl, PROPERTY_TYPES } from "../gis/properties";
import { BUILDING_USE_OPTIONS } from "../profiling/buildingUses";
import type { HousingUnit } from "./types";
import HousingDetailsEditor from "./HousingDetailsEditor";
import HousingLifecycleControls from "./HousingLifecycleControls";
type Page<T> = {
  count: number;
  results: T[];
  next: string | null;
  previous: string | null;
};
type HousingSummary = {
  housing_units: number;
  occupied_units: number;
  mapped_units: number | null;
};
type Occupancy = {
  id: string;
  household: string;
  housing_unit: string;
  valid_from: string;
  valid_to: string | null;
};
type HouseholdLink = Pick<
  MapHousehold,
  "id" | "label" | "reference" | "location"
>;
const today = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(
    new Date(),
  );
async function allPages<T>(
  url: string,
  params: Record<string, string | number> = {},
  signal?: AbortSignal,
) {
  const result: T[] = [];
  let page = 1;
  while (true) {
    const response = await api.get<Page<T>>(url, {
      signal,
      params: { ...params, page },
    });
    result.push(...response.data.results);
    if (!response.data.next) return result;
    page += 1;
  }
}

export function HousingUnitDirectory() {
  const [rows, setRows] = useState<HousingUnit[]>([]);
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(0);
  const [next, setNext] = useState<string | null>(null);
  const [previous, setPrevious] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [buildingUse, setBuildingUse] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [summary, setSummary] = useState<HousingSummary | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    api
      .get<Page<HousingUnit>>("housing-units/", {
        signal: controller.signal,
        params: {
          page,
          search: appliedSearch,
          ...(buildingUse ? { building_use: buildingUse } : {}),
          ...(status === "all" ? {} : { is_active: status === "active" }),
        },
      })
      .then(({ data }) => {
        if (!active) return;
        setRows(data.results);
        setCount(data.count);
        setNext(data.next);
        setPrevious(data.previous);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError(
          "Housing unit records are unavailable or your account does not have access.",
        );
        setLoading(false);
      });
    api
      .get<HousingSummary>("overview/")
      .then(({ data }) => {
        if (active) setSummary(data);
      })
      .catch(() => {
        if (active) setSummary(null);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [page, refresh, appliedSearch, status, buildingUse]);

  return (
    <section className="housing-registry">
      <header className="housing-page-heading">
        <div>
          <p className="eyebrow">COMMUNITY RECORDS / HOUSING</p>
          <h1>Housing units</h1>
          <p>
            Database records for physical housing units and their current
            household assignments.
          </p>
        </div>
        <button type="button" onClick={() => setCreateOpen((open) => !open)}>
          <Plus size={17} /> Add housing unit
        </button>
      </header>
      {createOpen && (
        <CreateHousingUnit
          onCancel={() => setCreateOpen(false)}
          onCreated={() => {
            setCreateOpen(false);
            setPage(1);
            setRefresh((v) => v + 1);
          }}
        />
      )}
      <section className="housing-stat-grid" aria-label="Housing unit summary">
        <div>
          <Building2 size={19} />
          <span>Matching units</span>
          <strong>
            {loading || error ? "—" : count.toLocaleString("en-PH")}
          </strong>
        </div>
        <div>
          <Building2 size={19} />
          <span>Occupied units</span>
          <strong>
            {typeof summary?.occupied_units === "number"
              ? summary.occupied_units.toLocaleString("en-PH")
              : "—"}
          </strong>
        </div>
        <div>
          <Building2 size={19} />
          <span>Without current household</span>
          <strong>
            {typeof summary?.housing_units === "number" &&
            typeof summary.occupied_units === "number"
              ? Math.max(
                  0,
                  summary.housing_units - summary.occupied_units,
                ).toLocaleString("en-PH")
              : "—"}
          </strong>
        </div>
        <div>
          <MapPinned size={19} />
          <span>Units with recorded locations</span>
          <strong>
            {typeof summary?.mapped_units === "number"
              ? summary.mapped_units.toLocaleString("en-PH")
              : "—"}
          </strong>
        </div>
      </section>
      <section className="panel housing-directory-panel">
        <form
          className="housing-filter-bar"
          onSubmit={(event) => {
            event.preventDefault();
            setPage(1);
            setAppliedSearch(search.trim());
            setRefresh((value) => value + 1);
          }}
        >
          <label className="housing-search">
            <span>Search housing units</span>
            <div>
              <Search size={16} aria-hidden="true" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Reference, label, house number, or address"
              />
            </div>
          </label>
          <label>
            Record status
            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Archived</option>
            </select>
          </label>
          <label>
            Filter building use
            <select
              value={buildingUse}
              onChange={(event) => {
                setBuildingUse(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All building uses</option>
              {BUILDING_USE_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <button type="submit">Search all housing units</button>
          <span className="housing-record-count">
            {loading || error ? "—" : `${count} records`}
          </span>
        </form>
        {!loading && !error && (
          <p className="housing-page-note">
            Search, status and building use apply to the full database registry.
            Occupancy and location summaries cover active units across the
            registry. A recorded location may be unverified or rejected. Missing
            household links do not establish physical vacancy.
          </p>
        )}
        {error && (
          <p role="alert" className="notice">
            {error}
            <button
              type="button"
              onClick={() => setRefresh((value) => value + 1)}
            >
              Retry housing directory
            </button>
          </p>
        )}
        {loading && <p role="status">Loading housing units…</p>}
        {!loading && !error && !rows.length && (
          <div className="housing-empty">
            <Building2 size={27} />
            <strong>
              {appliedSearch || status !== "all" || buildingUse
                ? "No housing units match these filters"
                : "No housing units recorded"}
            </strong>
            <span>
              Add an existing housing unit to begin linking household occupancy
              records.
            </span>
          </div>
        )}
        {!loading && !error && rows.length > 0 && (
          <div className="housing-table-scroll">
            <table>
              <caption className="sr-only">
                Database housing units, page {page}
              </caption>
              <thead>
                <tr>
                  <th>Housing unit</th>
                  <th>House number</th>
                  <th>Address</th>
                  <th>Recorded purok</th>
                  <th>Property type</th>
                  <th>Building use</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((unit) => (
                  <tr key={unit.id}>
                    <td>
                      <Link to={`/housing/${unit.id}`}>{unit.label}</Link>
                      <small>{unit.reference}</small>
                    </td>
                    <td>{unit.house_number || "Not assigned"}</td>
                    <td>{unit.address_text || "Not recorded"}</td>
                    <td>{unit.purok_sitio || "Not recorded"}</td>
                    <td>
                      {PROPERTY_TYPES[unit.property_type ?? ""] ??
                        "Not recorded"}
                    </td>
                    <td>{unit.building_use ?? "Not recorded"}</td>
                    <td>
                      <span
                        className={`household-status ${unit.is_active ? "is-active" : ""}`}
                      >
                        {unit.is_active ? "Active" : "Archived"}
                      </span>
                    </td>
                    <td>
                      <Link to={`/housing/${unit.id}`}>
                        View details <ArrowRight size={14} />
                      </Link>
                      <Link to={propertyMapUrl(unit.id)}>
                        View on property map
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(next || previous) && (
          <nav className="housing-pagination" aria-label="Housing unit pages">
            <button
              className="secondary"
              disabled={!previous || loading}
              onClick={() => setPage((n) => n - 1)}
            >
              Previous
            </button>
            <span>
              Page {page} · {count} total
            </span>
            <button
              className="secondary"
              disabled={!next || loading}
              onClick={() => setPage((n) => n + 1)}
            >
              Next
            </button>
          </nav>
        )}
      </section>
    </section>
  );
}

function CreateHousingUnit({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: () => void;
}) {
  const [label, setLabel] = useState("");
  const [houseNumber, setHouseNumber] = useState("");
  const [address, setAddress] = useState("");
  const [purok, setPurok] = useState("");
  const [propertyType, setPropertyType] = useState("PRIVATE_HOME");
  const [buildingUse, setBuildingUse] = useState("Not recorded");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current && !request.current.signal.aborted) return;
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setError("");
    try {
      await api.get("auth/csrf/", { signal: controller.signal });
      controller.signal.throwIfAborted();
      await api.post(
        "housing-units/",
        {
          label: label.trim(),
          house_number: houseNumber.trim(),
          address_text: address.trim(),
          purok_sitio: purok.trim(),
          property_type: propertyType,
          building_use: buildingUse,
        },
        { signal: controller.signal },
      );
      controller.signal.throwIfAborted();
      onCreated();
    } catch (failure) {
      if (controller.signal.aborted) return;
      const response = (
        failure as {
          response?: { status?: number; data?: Record<string, unknown> };
        }
      ).response;
      setError(
        response?.status === 403
          ? "You do not have permission to add housing units."
          : response?.status === 400
            ? "Check the housing unit details and try again."
            : "The housing unit was not saved. Check your connection and try again.",
      );
      setSaving(false);
    } finally {
      if (request.current === controller) request.current = null;
    }
  }
  return (
    <form className="panel housing-create-form" onSubmit={submit}>
      <div>
        <h2>Add a housing unit</h2>
        <p>
          Enter an actual housing unit. Its reference is generated by the
          system.
        </p>
      </div>
      <div className="housing-create-fields">
        <label>
          Building use
          <select
            value={buildingUse}
            disabled={saving}
            onChange={(event) => setBuildingUse(event.target.value)}
          >
            {BUILDING_USE_OPTIONS.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label>
          Property type
          <select
            value={propertyType}
            disabled={saving}
            onChange={(event) => setPropertyType(event.target.value)}
          >
            {Object.entries(PROPERTY_TYPES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Housing unit label{" "}
          <input
            required
            maxLength={150}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. Payahan residence"
          />
        </label>
        <label>
          House number{" "}
          <input
            maxLength={50}
            value={houseNumber}
            onChange={(e) => setHouseNumber(e.target.value)}
            placeholder="Optional"
          />
        </label>
        <label>
          Address{" "}
          <input
            maxLength={500}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Street or sitio details"
          />
        </label>
        <label>
          Recorded purok{" "}
          <input
            maxLength={150}
            value={purok}
            onChange={(e) => setPurok(e.target.value)}
            placeholder="Optional staff-recorded label"
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      <div className="housing-form-actions">
        <button
          type="button"
          className="secondary"
          disabled={saving}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save housing unit"}
        </button>
      </div>
    </form>
  );
}

export function HousingUnitDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [savingLifecycle, setSavingLifecycle] = useState(false);
  const [unit, setUnit] = useState<HousingUnit | null>(null);
  const [occupancies, setOccupancies] = useState<Occupancy[]>([]);
  const [households, setHouseholds] = useState<HouseholdLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [purok, setPurok] = useState("");
  const [savingPurok, setSavingPurok] = useState(false);
  const [savingMetadata, setSavingMetadata] = useState(false);
  const [purokError, setPurokError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [relationshipWarning, setRelationshipWarning] = useState("");
  const [occupancyUnavailable, setOccupancyUnavailable] = useState(false);
  const detailGeneration = useRef(0);
  const detailMutation = useRef<AbortController | null>(null);
  useEffect(() => {
    let active = true;
    detailGeneration.current++;
    const controller = new AbortController();
    setLoading(true);
    setUnit(null);
    setOccupancies([]);
    setHouseholds([]);
    setRelationshipWarning("");
    setOccupancyUnavailable(false);
    setSavingPurok(false);
    setSavingMetadata(false);
    setSavingLifecycle(false);
    setPurokError("");
    setError("");
    Promise.all([
      api.get<HousingUnit>(`housing-units/${encodeURIComponent(id)}/`, {
        signal: controller.signal,
      }),
      allPages<Occupancy>(
        "household-occupancies/",
        { housing_unit: id },
        controller.signal,
      ).catch(() => {
        if (active) setOccupancyUnavailable(true);
        return [];
      }),
      allPages<HouseholdLink>("households/", {}, controller.signal).catch(
        () => {
          if (active)
            setRelationshipWarning(
              "Household labels are unavailable. Occupancy references are retained below.",
            );
          return [];
        },
      ),
      allPages<MapHousehold>("gis/households/", {}, controller.signal).catch(
        () => {
          if (active)
            setRelationshipWarning(
              "Household map details are unavailable. Use the physical property map to review its location.",
            );
          return [];
        },
      ),
    ])
      .then(([unitResponse, occupancyResponse, householdRows, mapRows]) => {
        if (!active) return;
        setUnit(unitResponse.data);
        setPurok(unitResponse.data.purok_sitio || "");
        setOccupancies(occupancyResponse);
        const mapById = new Map(mapRows.map((row) => [row.id, row]));
        setHouseholds(
          householdRows.map((household) => ({
            ...household,
            location: mapById.get(household.id)?.location ?? null,
          })),
        );
        setLoading(false);
      })
      .catch((failure: { response?: { status?: number } }) => {
        if (!active) return;
        setError(
          failure.response?.status === 404
            ? "This housing unit was not found."
            : "Housing unit details are unavailable or your account does not have access.",
        );
        setLoading(false);
      });
    return () => {
      active = false;
      detailGeneration.current++;
      controller.abort();
      detailMutation.current?.abort();
    };
  }, [id, refresh]);
  const current = occupancies.filter(
    (item) =>
      item.valid_from <= today() &&
      (!item.valid_to || item.valid_to >= today()),
  );
  const linkedHouseholds = current.map((occupancy) => ({
    occupancy,
    household: households.find((item) => item.id === occupancy.household),
  }));
  return (
    <>
      <div className="housing-detail-heading">
        <Link to="/housing">
          <ArrowLeft size={16} /> Back to housing units
        </Link>
        <span>COMMUNITY RECORDS / HOUSING UNITS</span>
      </div>
      <header className="housing-page-heading housing-detail-title">
        <div>
          <p className="eyebrow">HOUSING UNIT PROFILE</p>
          <h1>{unit?.label ?? "Housing unit details"}</h1>
          <p>Saved housing details and effective household occupancy.</p>
          {unit && (
            <>
              <Link to={propertyMapUrl(unit.id)}>
                View physical property on map
              </Link>{" "}
              {unit.is_active && (
                <Link to={`/field/map?property=${encodeURIComponent(unit.id)}`}>
                  Capture in field workspace
                </Link>
              )}
            </>
          )}
        </div>
        {unit && (
          <span
            className={`household-status ${unit.is_active ? "is-active" : ""}`}
          >
            {unit.is_active ? "Active" : "Archived"}
          </span>
        )}
      </header>
      {error && (
        <p role="alert" className="notice">
          {error}
          <button
            type="button"
            onClick={() => setRefresh((value) => value + 1)}
          >
            Retry housing details
          </button>
        </p>
      )}
      {loading && <p role="status">Loading housing unit…</p>}
      {unit && (
        <div className="housing-detail-grid">
          <section className="panel housing-detail-card">
            <h2>
              <Building2 size={19} /> Housing information
            </h2>
            {relationshipWarning && <p role="status">{relationshipWarning}</p>}
            <dl>
              <div>
                <dt>Unit reference</dt>
                <dd>{unit.reference}</dd>
              </div>
              <div>
                <dt>Building use</dt>
                <dd>{unit.building_use ?? "Not recorded"}</dd>
              </div>
              <div>
                <dt>House number</dt>
                <dd>{unit.house_number || "Not assigned"}</dd>
              </div>
              <div>
                <dt>Address</dt>
                <dd>{unit.address_text || "Not recorded"}</dd>
              </div>
              <div>
                <dt>Recorded purok</dt>
                <dd>{unit.purok_sitio || "Not recorded"}</dd>
              </div>
              <div>
                <dt>Record status</dt>
                <dd>{unit.is_active ? "Active" : "Archived"}</dd>
              </div>
              <div>
                <dt>Property type</dt>
                <dd>
                  {PROPERTY_TYPES[unit.property_type ?? ""] ?? "Not recorded"}
                </dd>
              </div>
            </dl>
            <HousingDetailsEditor
              key={unit.id}
              unit={unit}
              disabled={savingPurok || savingLifecycle}
              onPendingChange={setSavingMetadata}
              onSaved={(saved) => {
                setUnit(saved);
                setPurok(saved.purok_sitio || "");
              }}
            />
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                if (savingPurok || savingMetadata || savingLifecycle) return;
                const generation = detailGeneration.current;
                const controller = new AbortController();
                detailMutation.current = controller;
                setSavingPurok(true);
                setPurokError("");
                try {
                  await api.get("auth/csrf/", { signal: controller.signal });
                  controller.signal.throwIfAborted();
                  if (generation !== detailGeneration.current) return;
                  const { data } = await api.patch<HousingUnit>(
                    `housing-units/${encodeURIComponent(id)}/`,
                    { purok_sitio: purok.trim() },
                    { signal: controller.signal },
                  );
                  if (generation !== detailGeneration.current) return;
                  setUnit(data);
                  setPurok(data.purok_sitio || "");
                } catch {
                  if (generation !== detailGeneration.current) return;
                  setPurokError(
                    "Recorded purok could not be saved. Check your permission and connection.",
                  );
                } finally {
                  if (generation === detailGeneration.current)
                    setSavingPurok(false);
                }
              }}
            >
              <label>
                Update recorded purok{" "}
                <input
                  maxLength={150}
                  disabled={savingMetadata || savingPurok || savingLifecycle}
                  value={purok}
                  onChange={(event) => setPurok(event.target.value)}
                />
              </label>
              <button
                type="submit"
                disabled={savingPurok || savingMetadata || savingLifecycle}
              >
                Save recorded purok
              </button>
              {purokError && <p role="alert">{purokError}</p>}
            </form>
          </section>
          <section className="panel housing-detail-card housing-occupancy-card">
            <h2>
              <Building2 size={19} /> Current household occupancy{" "}
              <span>
                {occupancyUnavailable ? "Unavailable" : current.length}
              </span>
            </h2>
            {occupancyUnavailable ? (
              <div role="status">
                <p>
                  Household occupancy could not be loaded. Housing details
                  remain available; no vacancy or household count has been
                  inferred.
                </p>
                <button
                  type="button"
                  className="secondary"
                  disabled={savingMetadata || savingPurok || savingLifecycle}
                  onClick={() => setRefresh((value) => value + 1)}
                >
                  Retry occupancy details
                </button>
              </div>
            ) : !current.length ? (
              <p>No effective household occupancy is recorded for this unit.</p>
            ) : (
              <div className="housing-linked-list">
                {linkedHouseholds.map(({ occupancy, household }) => (
                  <article key={occupancy.id}>
                    <div>
                      <strong>{household?.label ?? "Household record"}</strong>
                      <small>
                        {household?.reference ?? occupancy.household} · Since{" "}
                        {occupancy.valid_from}
                      </small>
                    </div>
                    <div className="housing-actions">
                      <Link to={householdUrl(occupancy.household)}>
                        View household
                      </Link>
                      {household?.location && (
                        <Link to={householdMapUrl(occupancy.household)}>
                          <MapPinned size={15} /> View on map
                        </Link>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
            <p className="housing-data-note">
              Past occupancy periods are retained in the database; this panel
              shows periods effective today.
            </p>
          </section>

          <HousingLifecycleControls
            key={unit.id}
            unit={unit}
            disabled={savingMetadata || savingPurok}
            onPendingChange={setSavingLifecycle}
            onChanged={(saved) => {
              setUnit(saved);
              setPurok(saved.purok_sitio || "");
            }}
            onDeleted={() => navigate("/housing", { replace: true })}
          />
        </div>
      )}
    </>
  );
}
