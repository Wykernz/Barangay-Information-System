import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  boundaryLabel,
  parseBoundary,
  type Boundary,
} from "../features/gis/boundary";
import axios from "axios";
import GeographicMap from "../features/gis/GeographicMap";
import HouseNumberEditor from "../features/gis/HouseNumberEditor";
import Directions from "../features/gis/Directions";
import {
  HazardLayerControls,
  useHazardLayers,
} from "../features/gis/HazardLayers";
import {
  gisApi,
  householdUrl,
  householdLocationLabel,
  householdLocationStatus,
  type MapConfiguration,
  type MapHousehold,
  type Position,
} from "../features/gis/api";

export default function MapPage() {
  const hazards = useHazardLayers();
  const [params, setParams] = useSearchParams();
  const [configuration, setConfiguration] = useState<MapConfiguration | null>(
    null,
  );
  const [householdRecords, setHouseholds] = useState<MapHousehold[]>([]);
  const households = useMemo(() => {
    const conflicting = new Set<string>();
    const revisionByUnit = new Map<string, string | null>();

    for (const row of householdRecords) {
      if (!row.housing_unit) continue;
      const unit = row.housing_unit;
      const revision = row.location?.id ?? null;

      if (
        row.location_conflict ||
        (revisionByUnit.has(unit) &&
          revisionByUnit.get(unit) !== revision)
      ) {
        conflicting.add(unit);
      }

      revisionByUnit.set(unit, revision);
    }

    return householdRecords.map((row) =>
      row.housing_unit && conflicting.has(row.housing_unit)
        ? { ...row, location_conflict: true, location: null }
        : row,
    );
  }, [householdRecords]);
  const [loadingHouseholds, setLoadingHouseholds] = useState(true);
  const [householdLoadError, setHouseholdLoadError] = useState(false);
  const [boundary, setBoundary] = useState<Boundary | null>(null);
  const [boundaryFocus, setBoundaryFocus] = useState(0);
  const [boundaryError, setBoundaryError] = useState("");
  const [configurationError, setConfigurationError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [tileError, setTileError] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Position | null>(null);
  const [source, setSource] = useState("");
  const [accuracy, setAccuracy] = useState("");
  const [saving, setSaving] = useState(false);
  const selectedId = params.get("household");
  const selected = households.find((row) => row.id === selectedId);
  const provider = configuration?.providers.find(
    (item) =>
      item.id === "street" &&
      !item.engine &&
      item.available !== false &&
      item.url === "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  );
  const centerOutsideBoundary =
    configuration &&
    boundary?.bbox &&
    (configuration.center[1] < boundary.bbox[0] ||
      configuration.center[1] > boundary.bbox[2] ||
      configuration.center[0] < boundary.bbox[1] ||
      configuration.center[0] > boundary.bbox[3]);
  const [search, setSearch] = useState("");
  const [locationFilter, setLocationFilter] = useState("all");
  const [occupancyFilter, setOccupancyFilter] = useState("all");
  const conflictingUnits = new Set(
    households
      .filter((row) => row.location_conflict && row.housing_unit)
      .map((row) => row.housing_unit as string),
  );
  const linkedUnits = new Map<string, boolean>();
  for (const row of households) {
    if (!row.housing_unit) continue;
    linkedUnits.set(
      row.housing_unit,
      (linkedUnits.get(row.housing_unit) ?? false) ||
        Boolean(
          !conflictingUnits.has(row.housing_unit) &&
            householdLocationStatus(row) === "mapped",
        ),
    );
  }
  const invalidUnits = new Set(
    households
      .filter(
        (row) =>
          row.housing_unit &&
          householdLocationStatus(row) === "invalid" &&
          !conflictingUnits.has(row.housing_unit),
      )
      .map((row) => row.housing_unit as string),
  );
  const mappedUnits = [...linkedUnits.entries()].filter(
    ([unit, mapped]) => mapped && !invalidUnits.has(unit),
  ).length;
  const reviewUnits = new Set([...conflictingUnits, ...invalidUnits]);
  const searchKey = search.trim().toLowerCase();
  const visibleHouseholds = households.filter((row) => {
    const locationStatus = householdLocationStatus(row);
    return (
      (locationFilter === "all" ||
        locationStatus === locationFilter ||
        (locationFilter === "needs-location" &&
          ["unmapped", "rejected"].includes(locationStatus))) &&
      (occupancyFilter === "all" ||
        row.is_active === (occupancyFilter === "active")) &&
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
          .includes(searchKey),
      )
    );
  });
  useEffect(() => {
    let active = true;
    let configured = false;
    const controller = new AbortController();
    const { signal } = controller;
    setConfigurationError("");
    setBoundaryError("");
    setBoundary(null);
    setError("");
    setLoadingHouseholds(true);
    setHouseholdLoadError(false);
    setHouseholds([]);
    gisApi
      .config(signal)
      .then((config) => {
        signal.throwIfAborted();
        configured = true;
        if (active) setConfiguration(config);
        return fetch(config.boundary_url, { signal });
      })
      .then(async (response) => {
        if (!response.ok) throw Error("Boundary unavailable");
        const data = parseBoundary(await response.json());
        if (active) {
          setBoundary(data);
          setBoundaryFocus((value) => value + 1);
        }
      })
      .catch((failure: unknown) => {
        if (!active) return;
        if (!configured) {
          const status = axios.isAxiosError(failure)
            ? failure.response?.status
            : undefined;
          setConfigurationError(
            status === 404
              ? "The map service is unavailable. Contact your administrator if retrying does not help."
              : "Cannot load the map service. Check your connection and sign-in, then retry the map.",
          );
        } else {
          setBoundaryError(
            "Boundary unavailable. No boundary has been inferred.",
          );
        }
      });
    gisApi
      .households(signal)
      .then((rows) => {
        if (active) {
          setHouseholds(rows);
          setLoadingHouseholds(false);
        }
      })
      .catch(() => {
        if (active) {
          setLoadingHouseholds(false);
          setHouseholdLoadError(true);
          setError(
            "Cannot load database households. Check your permissions and connection.",
          );
        }
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [loadAttempt]);
  useEffect(() => {
    setEditing(false);
    setDraft(null);
    setMessage("");
  }, [selectedId]);
  function select(id: string) {
    if (!saving) setParams({ household: id });
  }
  async function save() {
    if (
      !selected ||
      !draft ||
      saving ||
      loadingHouseholds ||
      householdLoadError ||
      !configuration?.can_edit ||
      !selected.is_active ||
      !selected.housing_unit ||
      selected.occupancy_conflict ||
      selected.location_conflict ||
      conflictingUnits.has(selected.housing_unit)
    ) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const saved = await gisApi.save(selected, draft, source, accuracy);
      if (
        saved.id !== selected.id ||
        saved.housing_unit !== selected.housing_unit ||
        saved.occupancy_conflict ||
        saved.location_conflict ||
        !saved.location
      ) {
        throw new Error("Location response requires reconciliation.");
      }
      setHouseholds((rows) =>
        rows.map((row) =>
          row.housing_unit === saved.housing_unit
            ? {
                ...row,
                location: saved.location,
                location_conflict: saved.location_conflict,
              }
            : row,
        ),
      );
      setEditing(false);
      setDraft(null);
      setMessage(
        "House location saved to the database. Verification is still required.",
      );
    } catch (failure) {
      const status = axios.isAxiosError(failure)
        ? failure.response?.status
        : undefined;
      setEditing(false);
      setDraft(null);
      setError(
        status === 409
          ? "Location or housing assignment changed. Refresh records before editing again."
          : "Location save could not be confirmed. Refresh records before attempting another correction.",
      );
      setHouseholdLoadError(true);
      setHouseholds([]);
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <Link className="mobile-field-entry" to="/field/map">
        Open dedicated field map
      </Link>
      <div className="gis-page-heading gis-command-header">
        <div>
          <p className="eyebrow">GEOGRAPHIC INFORMATION</p>
          <h1>Housing map</h1>
          <Link to="/gis/properties">
            Browse physical properties and GIS summary
          </Link>
          <p>
            Barangay Payahan, Calbayog City, Samar · Staff housing locations
          </p>
        </div>
        <Link className="gis-action-link" to="/gis/properties">
          Property workspace
        </Link>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {householdLoadError && (
        <button
          className="secondary"
          disabled={saving || loadingHouseholds}
          onClick={() => setLoadAttempt((attempt) => attempt + 1)}
        >
          Refresh household records
        </button>
      )}
      {message && <p role="status">{message}</p>}
      {configurationError && (
        <section className="panel" role="alert">
          <p>{configurationError}</p>
          {import.meta.env.DEV && (
            <pre>
              <code>
                {
                  ".\\scripts\\python.cmd scripts/dev.py runserver 127.0.0.1:8000"
                }
              </code>
            </pre>
          )}
          <button onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
            Retry map
          </button>
        </section>
      )}
      {!configuration && !configurationError && !boundaryError && (
        <p role="status">Loading map configuration…</p>
      )}
      {boundaryError && <p role="status">{boundaryError}</p>}
      {configuration && (
        <section className="panel gis-workspace-panel">
          <div className="gis-coverage" aria-label="Map coverage">
            <div>
              <strong>
                {loadingHouseholds || householdLoadError
                  ? "—"
                  : linkedUnits.size}
              </strong>
              <span>Linked housing units</span>
            </div>
            <div>
              <strong>
                {loadingHouseholds || householdLoadError ? "—" : mappedUnits}
              </strong>
              <span>Mapped units</span>
            </div>
            <div>
              <strong>
                {loadingHouseholds || householdLoadError
                  ? "—"
                  : linkedUnits.size - mappedUnits - reviewUnits.size}
              </strong>
              <span>Unmapped or rejected linked units</span>
            </div>
            <div>
              <strong>
                {loadingHouseholds || householdLoadError
                  ? "—"
                  : reviewUnits.size}
              </strong>
              <span>Units requiring location review</span>
            </div>
            <div>
              <strong>
                {loadingHouseholds || householdLoadError
                  ? "—"
                  : households.filter(
                      (row) => !row.housing_unit && !row.occupancy_conflict,
                    ).length}
              </strong>
              <span>Households without a unit</span>
            </div>
            <div>
              <strong>
                {loadingHouseholds || householdLoadError
                  ? "—"
                  : households.filter((row) => row.occupancy_conflict).length}
              </strong>
              <span>Households requiring assignment review</span>
            </div>
          </div>
          <details className="assignment-guide">
            <summary>How to assign a house</summary>
            <ol>
              <li>Select a database household from the map directory.</li>
              <li>
                Use Assign house number to record its existing number.
                Households sharing a house share its number.
              </li>
              <li>
                Choose Set house location, click the actual house and adjust the
                pin, then save with a location source.
              </li>
            </ol>
            <p>
              Pin saving requires GIS storage and location permissions. If no
              housing unit is assigned, link the household to its housing unit
              first. Sample profiling records are separate from database
              households.
            </p>
          </details>
          <HazardLayerControls state={hazards} />
          <div className="toolbar">
            {boundary && (
              <button
                className="secondary"
                onClick={() => setBoundaryFocus((value) => value + 1)}
              >
                Show Payahan boundary
              </button>
            )}
            <span>OpenStreetMap street map (internet required)</span>
          </div>
          {!provider && (
            <p role="status">
              Street map unavailable. The local boundary and manual coordinates
              remain available.
            </p>
          )}
          {tileError && (
            <p role="status">
              Street tiles could not load. The boundary and manual location
              capture remain available.
            </p>
          )}
          {!configuration.gis_enabled && (
            <p role="status">
              Location saving is currently unavailable. You can still browse the
              map and records.
            </p>
          )}
          {boundary?.metadata && (
            <p className="tag">
              {boundaryLabel(boundary.metadata)} · Version{" "}
              {boundary.metadata.boundary_version} · Source{" "}
              {boundary.metadata.source_date ?? "date not recorded"} ·{" "}
              <a
                href={boundary.metadata.source_url}
                target="_blank"
                rel="noreferrer"
              >
                Dataset and provenance
              </a>
            </p>
          )}
          <div className="gis-layout">
            <GeographicMap
              configuration={configuration}
              provider={provider}
              households={households.filter(
                (row) => householdLocationStatus(row) === "mapped",
              )}
              selected={
                selected && householdLocationStatus(selected) !== "mapped"
                  ? { ...selected, location: null }
                  : selected
              }
              draft={draft}
              editing={
                editing &&
                !saving &&
                !loadingHouseholds &&
                !householdLoadError &&
                !selected?.location_conflict &&
                !selected?.occupancy_conflict &&
                !conflictingUnits.has(selected?.housing_unit ?? "")
              }
              boundary={boundary}
              boundaryFocus={boundaryFocus}
              hazard={
                hazards.data && hazards.selected
                  ? { data: hazards.data, layer: hazards.selected }
                  : null
              }
              onSelect={select}
              onPosition={setDraft}
              onTileError={() => setTileError(true)}
            />
            <div
              className="gis-sidebar"
              role="complementary"
              aria-label="Household map details"
            >
              {selectedId && !selected && (
                <p role="status">
                  This household is unavailable in the database map directory.
                  Sample profiles are not database records.
                </p>
              )}
              {selected && (
                <>
                  <h2>{selected.label}</h2>
                  <p>{selected.reference}</p>
                  {configuration.can_number_houses && selected.housing_unit ? (
                    <HouseNumberEditor
                      key={selected.housing_unit}
                      unitId={selected.housing_unit}
                      number={selected.house_number ?? ""}
                      onSaved={(number) =>
                        setHouseholds((rows) =>
                          rows.map((row) =>
                            row.housing_unit === selected.housing_unit
                              ? { ...row, house_number: number }
                              : row,
                          ),
                        )
                      }
                    />
                  ) : (
                    <p>
                      House number: {selected.house_number || "Not numbered"}
                    </p>
                  )}
                  <p>
                    Housing unit: {selected.housing_label ?? "Not assigned"}
                  </p>
                  <p>
                    {selected.location && !selected.location_conflict
                      ? `${selected.location.latitude}, ${selected.location.longitude} · ${selected.location.verification_status}`
                      : householdLocationLabel(selected)}
                  </p>
                  {selected.location && !selected.location_conflict && (
                    <p>
                      Source: {selected.location.source} · Accuracy:{" "}
                      {selected.location.accuracy_m
                        ? `${selected.location.accuracy_m} m`
                        : "Not recorded"}
                    </p>
                  )}
                  <Link to={householdUrl(selected.id)}>
                    View household details
                  </Link>
                  <Directions
                    location={selected.location_conflict ? null : selected.location}
                  />
                  {households
                    .filter(
                      (row) =>
                        row.housing_unit &&
                        row.housing_unit === selected.housing_unit &&
                        row.id !== selected.id,
                    )
                    .map((row) => (
                      <p key={row.id}>
                        Also in this house:{" "}
                        <button
                          className="secondary"
                          disabled={saving}
                          onClick={() => select(row.id)}
                        >
                          {row.label}
                        </button>
                      </p>
                    ))}
                  {selected.occupancy_conflict && (
                    <p role="alert">
                      Review conflicting housing assignments before locating
                      this household.
                    </p>
                  )}
                  {selected.location_conflict && (
                    <p role="alert">
                      Multiple current location revisions require review.
                      Location capture and correction are unavailable until
                      the conflict is resolved.
                    </p>
                  )}
                  {configuration.can_edit &&
                    !householdLoadError &&
                    !loadingHouseholds &&
                    !selected.location_conflict &&
                    selected.housing_unit &&
                    !conflictingUnits.has(selected.housing_unit) &&
                    selected.is_active &&
                    !selected.occupancy_conflict &&
                    !editing && (
                      <button
                        onClick={() => {
                          setEditing(true);
                          setDraft(selected.location);
                          setSource("");
                          setAccuracy("");
                        }}
                      >
                        Set house location
                      </button>
                    )}
                  {!configuration.can_edit &&
                    configuration.can_number_houses &&
                    selected.housing_unit &&
                    selected.is_active &&
                    !selected.occupancy_conflict && (
                      <div>
                        <button className="secondary" disabled>
                          Set house location
                        </button>
                        <p role="status">
                          {!configuration.gis_enabled
                            ? "Location saving is unavailable on this server. Contact your administrator."
                            : "Your account needs location capture and correction permissions to assign this house."}
                        </p>
                      </div>
                    )}
                  {editing &&
                    !loadingHouseholds &&
                    !householdLoadError &&
                    !selected.location_conflict &&
                    !selected.occupancy_conflict &&
                    !conflictingUnits.has(selected.housing_unit ?? "") && (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void save();
                      }}
                    >
                      <p>
                        Click the actual house, then drag the marker to adjust.
                        Saving updates all households sharing this housing unit.
                      </p>
                      <fieldset disabled={saving}>
                        <legend>Proposed location</legend>
                        <p>
                          {draft
                            ? `${draft.latitude.toFixed(6)}, ${draft.longitude.toFixed(6)}`
                            : "Click the map to select a point."}
                        </p>
                        <label>
                          Location source
                          <input
                            value={source}
                            onChange={(event) => setSource(event.target.value)}
                            maxLength={200}
                            required
                          />
                        </label>
                        <label>
                          Accuracy in metres (if known)
                          <input
                            type="number"
                            min="0"
                            max="999999.99"
                            step="0.01"
                            value={accuracy}
                            onChange={(event) =>
                              setAccuracy(event.target.value)
                            }
                          />
                        </label>
                        <button disabled={!draft || !source.trim()}>
                          {saving ? "Saving…" : "Save location"}
                        </button>
                        <button
                          className="secondary"
                          type="button"
                          onClick={() => {
                            setEditing(false);
                            setDraft(null);
                          }}
                        >
                          Cancel
                        </button>
                      </fieldset>
                    </form>
                  )}
                </>
              )}
              <h2>Household directory</h2>
              <label>
                Find household, housing unit, or location
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Reference, house number, or coordinates"
                />
              </label>
              <label>
                Household status
                <select
                  value={occupancyFilter}
                  onChange={(event) => setOccupancyFilter(event.target.value)}
                >
                  <option value="all">All households</option>
                  <option value="active">Active households</option>
                  <option value="inactive">Inactive households</option>
                </select>
              </label>
              <p className="gis-filter-note">
                Purok filtering will be available when a reviewed purok field is
                stored with the database housing records.
              </p>
              <label>
                Location status
                <select
                  value={locationFilter}
                  onChange={(event) => setLocationFilter(event.target.value)}
                >
                  <option value="all">All locations</option>
                  <option value="mapped">Recorded locations</option>
                  <option value="needs-location">Unmapped or rejected</option>
                  <option value="invalid">Invalid locations</option>
                  <option value="conflict">Location conflicts</option>
                  <option value="assignment-conflict">Assignment conflicts</option>
                </select>
              </label>
              {visibleHouseholds.map((row) => (
                <div className="gis-household" key={row.id}>
                  <button
                    className="secondary"
                    disabled={saving}
                    onClick={() => select(row.id)}
                  >
                    {row.label}
                  </button>
                  <small>
                    {householdLocationLabel(row)}
                  </small>
                </div>
              ))}
              {loadingHouseholds && <p role="status">Loading households…</p>}
              {!loadingHouseholds &&
                !householdLoadError &&
                !households.length && <p>No accessible database households.</p>}
              {!loadingHouseholds &&
                households.length > 0 &&
                !visibleHouseholds.length && (
                  <p>No households match the current filters.</p>
                )}
            </div>
          </div>
          {provider?.licence && (
            <p>
              <a href={provider.licence} target="_blank" rel="noreferrer">
                Provider licence and usage terms
              </a>
            </p>
          )}
        </section>
      )}
      {centerOutsideBoundary && (
        <p role="status">
          The requested starting view is outside this dataset’s boundary extent.
          Choose Show Payahan boundary to view the published outline.
        </p>
      )}
    </>
  );
}
