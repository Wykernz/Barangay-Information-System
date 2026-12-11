import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  LocateFixed,
  MapPinned,
  Menu,
  Search,
  List,
  CloudUpload,
  Layers,
  LockKeyhole,
} from "lucide-react";
import L from "leaflet";
import axios from "axios";
import GeographicMap from "../gis/GeographicMap";
import GeographicValidationPanel from "../gis/GeographicValidationPanel";
import { boundaryLabel, parseBoundary, type Boundary } from "../gis/boundary";
import {
  buildProperties,
  loadPropertyData,
  loadCurrentPropertyLocation,
  propertyMapUrl,
  revisionCoordinates,
  savePropertyLocation,
  PROPERTY_TYPES,
  type MapProperty,
  type PropertyData,
  type CurrentPropertyLocation,
} from "../gis/properties";
import { renderPropertyLayer } from "../gis/propertyLayer";
import {
  OfflineRecords,
  type UnlockedFieldCopy,
} from "../../pwa/OfflineRecords";
import { useFieldLocationDraft } from "../../pwa/useFieldLocationDraft";
import { prepareLocationCommand } from "../../pwa/locationCommand";
import {
  queueLocationCommand,
  unlockOfflineSnapshot,
} from "../../pwa/offlineVault";
import { checkServer, type Connection } from "../../pwa/connection";
import { LocationSync } from "./FieldWorkspace";
import { ApplicationStatus } from "../../pwa/PwaStatus";
import type { MapConfiguration, MapHousehold } from "../gis/api";
import "../gis/properties.css";
import "./mobile-field.css";

const EMPTY: MapHousehold[] = [];
type Tab = "map" | "properties" | "queue" | "sync";
type FieldProperty = Omit<MapProperty, "is_active"> & {
  is_active: boolean | null;
};

export default function MobileFieldWorkspace({
  offline = false,
}: {
  offline?: boolean;
}) {
  const [params] = useSearchParams();
  const propertyId = params.get("property") ?? "";
  const [tab, setTab] = useState<Tab>("map");
  const [requestedId, setRequestedId] = useState(propertyId);
  useEffect(() => {
    setRequestedId(propertyId);
    setTab("map");
  }, [propertyId]);
  const chooseTab = (value: Tab, id = "") => {
    setRequestedId(id);
    setQueueCount(null);
    setTab(value);
  };
  const [queueCount, setQueueCount] = useState<number | null>(null);
  const [menu, setMenu] = useState(false);
  const [locked, setLocked] = useState(false);
  const [connection, setConnection] = useState<Connection>("checking");
  const checkConnection = useRef<() => void>(() => {});
  useEffect(() => {
    let controller: AbortController | undefined;
    let alive = true;
    const probe = () => {
      controller?.abort();
      controller = new AbortController();
      setConnection("checking");
      const current = controller;
      const timer = setTimeout(() => current.abort(), 6000);
      void checkServer(current.signal).then((value) => {
        clearTimeout(timer);
        if (alive && current === controller) setConnection(value);
      });
    };
    checkConnection.current = probe;
    const visibility = () => {
      if (document.hidden) {
        setLocked(true);
        setQueueCount(null);
        setRequestedId("");
      } else probe();
    };
    probe();
    const interval = setInterval(() => {
      if (!document.hidden) probe();
    }, 30000);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("online", probe);
    window.addEventListener("offline", probe);
    return () => {
      alive = false;
      checkConnection.current = () => {};
      controller?.abort();
      clearInterval(interval);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("online", probe);
      window.removeEventListener("offline", probe);
    };
  }, []);
  return (
    <main className="mobile-field" aria-label="Mobile field workspace">
      <header className="mobile-field-header">
        <img src="/barangay-logo.svg" alt="BIMS" />
        <div>
          <strong>BIMS Field</strong>
          <small>
            Barangay Payahan
            {queueCount !== null ? ` / ${queueCount} pending sync` : ""}
          </small>
        </div>
        <span className={`field-server ${connection}`} role="status">
          {connection === "reachable"
            ? "Server reachable"
            : connection === "checking"
              ? "Checking server"
              : "Server unavailable"}
        </span>
        <button
          aria-label="Field menu"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <Menu size={22} />
        </button>
      </header>
      {menu && (
        <nav className="mobile-menu" aria-label="Field menu">
          <ApplicationStatus
            fieldConnection={connection}
            onCheck={() => checkConnection.current()}
          />
          <Link to="/gis/properties">Full property workspace</Link>
          <Link to="/field">Prepare offline copy & app status</Link>
          <button
            onClick={() => {
              setLocked(true);
              setRequestedId("");
              setQueueCount(null);
              setMenu(false);
            }}
          >
            <LockKeyhole size={18} /> Lock workspace
          </button>
          <p>
            Indicative boundary. Staff verification is separate from geographic
            validation.
          </p>
        </nav>
      )}
      <div className="mobile-field-body">
        {locked ? (
          <section className="field-lock-card">
            <LockKeyhole />
            <h1>Field workspace locked</h1>
            <p>
              Property records and unsaved coordinates were cleared from this
              view.
            </p>
            <button onClick={() => setLocked(false)}>Resume field work</button>
          </section>
        ) : tab === "sync" ? (
          <section className="mobile-scroll-pane mobile-sync-pane" key="sync">
            <h1>Synchronization</h1>
            <p className="field-upload-intro">
              Review and upload saved locations. Staff verification happens
              separately.
            </p>
            {offline ? (
              <p>
                Reconnect and sign in to upload. Encrypted operations remain on
                this device.
              </p>
            ) : (
              <LocationSync />
            )}
          </section>
        ) : offline || tab === "queue" ? (
          <OfflineRecords
            key={tab}
            field
            renderUnlocked={(copy) =>
              tab === "queue" ? (
                <QueueReview copy={copy} onCount={setQueueCount} />
              ) : (
                <FieldCapture
                  key={tab}
                  tab={tab}
                  onTab={chooseTab}
                  initialId={requestedId}
                  copy={copy}
                  onCount={setQueueCount}
                />
              )
            }
          />
        ) : (
          <FieldCapture
            key={tab}
            tab={tab}
            onTab={chooseTab}
            initialId={requestedId}
            serverReachable={connection === "reachable"}
          />
        )}
      </div>
      <nav className="mobile-bottom-nav" aria-label="Field tabs">
        {(
          [
            ["map", MapPinned],
            ["properties", List],
            ["queue", Layers],
            ["sync", CloudUpload],
          ] as const
        ).map(([name, Icon]) => (
          <button
            key={name}
            aria-current={tab === name ? "page" : undefined}
            onClick={() => {
              chooseTab(name);
              setMenu(false);
            }}
          >
            <Icon size={21} />
            <span>
              {name === "map" ? "Map" : name[0].toUpperCase() + name.slice(1)}
            </span>
          </button>
        ))}
      </nav>
    </main>
  );
}

function QueueReview({
  copy,
  onCount,
}: {
  copy: UnlockedFieldCopy;
  onCount: (count: number | null) => void;
}) {
  useEffect(() => {
    onCount(copy.snapshot.queuedLocations?.length ?? 0);
    return () => onCount(null);
  }, [copy.snapshot, onCount]);
  return (
    <section className="mobile-scroll-pane">
      <h1>Encrypted location queue</h1>
      <p className="field-upload-intro">
        These locations are saved securely on this device. They have not yet
        been confirmed by the barangay database.
      </p>
      <button onClick={copy.lock}>Lock copy</button>
      <p role="status">
        {copy.snapshot.queuedLocations?.length ?? 0} pending synchronization
      </p>
      {copy.snapshot.queuedLocations?.map((command) => (
        <article className="mobile-property-card" key={command.operation_id}>
          <strong>
            {copy.snapshot.housingUnits?.find(
              (row) => row.id === command.housing_unit,
            )?.personId || command.housing_unit}
          </strong>
          <p>Saved locally / Unverified</p>
          <p>
            {command.coordinates[1]}, {command.coordinates[0]}
          </p>
          <p>{command.source}</p>
          <small>
            Expected revision: {command.expected_location ?? "None prepared"}
          </small>
        </article>
      ))}
      <p>
        To upload these locations, reconnect and open the Sync tab. Switching
        tabs locks this copy for your security.
      </p>
    </section>
  );
}

function FieldCapture({
  tab,
  onTab,
  copy,
  initialId = "",
  serverReachable = false,
  onCount,
}: {
  tab: Tab;
  onTab: (tab: Tab, id?: string) => void;
  copy?: UnlockedFieldCopy;
  initialId?: string;
  serverReachable?: boolean;
  onCount?: (count: number | null) => void;
}) {
  useEffect(() => {
    if (copy) onCount?.(copy.snapshot.queuedLocations?.length ?? 0);
    return () => onCount?.(null);
  }, [copy?.snapshot, onCount]);
  const [data, setData] = useState<PropertyData | null>(null);
  const [reload, setReload] = useState(0);
  const [comparison, setComparison] = useState<
    CurrentPropertyLocation | "unavailable" | null
  >(null);
  const [comparing, setComparing] = useState(false);
  const comparisonRequest = useRef(0);
  const [error, setError] = useState("");
  const [boundary, setBoundary] = useState<Boundary | null>(null);
  const [boundaryError, setBoundaryError] = useState("");
  const [selectedId, setSelectedId] = useState(initialId);
  const [search, setSearch] = useState("");
  const [unmapped, setUnmapped] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [review, setReview] = useState(false);
  const [manual, setManual] = useState(false);
  const [pin, setPin] = useState("");
  const [message, setMessage] = useState("");
  const [conflictIds, setConflictIds] = useState<Set<string>>(() => new Set());
  const conflict = conflictIds.has(selectedId);
  const [busy, setBusy] = useState(false);
  const [tileError, setTileError] = useState(false);
  const [map, setMap] = useState<L.Map | null>(null);
  const busyRef = useRef(false);
  const active = useRef(true);
  const operation = useRef<string | null>(null);
  const current = () =>
    active.current && !document.hidden && (!copy || copy.sessionIsCurrent());
  const draft = useFieldLocationDraft(current, busyRef);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      comparisonRequest.current++;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    if (!copy) {
      setData(null);
      setError("");
    }
    if (!copy)
      void loadPropertyData(controller.signal)
        .then((value) => {
          if (!controller.signal.aborted) setData(value);
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setError(
              "Property directory unavailable. Check staff permissions and connection.",
            );
        });
    return () => controller.abort();
  }, [copy === undefined, reload]);
  const boundaryUrl =
    data?.configuration.boundary_url ?? "/maps/payahan.geojson";
  useEffect(() => {
    const controller = new AbortController();
    void fetch(boundaryUrl, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw Error();
        return parseBoundary(await response.json());
      })
      .then((value) => {
        if (!controller.signal.aborted) setBoundary(value);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setBoundaryError(
            "Boundary unavailable. Coordinates can still be reviewed.",
          );
      });
    return () => controller.abort();
  }, [boundaryUrl]);
  const properties = useMemo<FieldProperty[]>(
    () =>
      copy
        ? (copy.snapshot.housingUnits ?? []).map((row) => ({
            id: row.id,
            reference: String(row.personId),
            label: "Prepared property",
            house_number: "",
            address_text: "",
            property_type: "",
            is_active: null,
            households: [],
            currentRevisionId:
              copy.snapshot.housingRevisionIds?.[row.id] ?? null,
            location: null,
            locationState: "unknown",
          }))
        : data
          ? buildProperties(data)
          : [],
    [data, copy?.snapshot],
  );
  const selected = properties.find((row) => row.id === selectedId);
  const visible = properties.filter(
    (row) =>
      (!unmapped || row.locationState === "unmapped") &&
      [row.reference, row.label, row.house_number].some((value) =>
        value.toLowerCase().includes(search.toLowerCase()),
      ),
  );
  const select = (id: string) => {
    if (busyRef.current) return;
    if (id === selectedId) {
      setExpanded(false);
      return;
    }
    draft.reset();
    comparisonRequest.current++;
    setComparison(null);
    setComparing(false);
    operation.current = null;
    setSelectedId(id);
    setReview(false);
    setExpanded(false);
    setManual(false);
    setMessage("");
  };
  const render = useCallback(
    (instance: L.Map) =>
      renderPropertyLayer(instance, {
        rows: visible
          .filter(
            (row) => row.locationState === "mapped" && row.is_active !== null,
          )
          .map((row) => ({ ...row, is_active: row.is_active === true })),
        selectedId,
        clustering: false,
        onSelect: select,
        onCluster: () => {},
      }),
    [properties, search, unmapped, selectedId],
  );
  const configuration: MapConfiguration = data?.configuration ?? {
    center: boundary
      ? [
          L.geoJSON(boundary).getBounds().getCenter().lat,
          L.geoJSON(boundary).getBounds().getCenter().lng,
        ]
      : [0, 0],
    zoom: boundary ? 16 : 2,
    gis_enabled: false,
    can_edit: false,
    boundary_url: boundaryUrl,
    providers: [],
  };
  const position =
    draft.latitude.trim() &&
    draft.longitude.trim() &&
    Number.isFinite(Number(draft.latitude)) &&
    Number.isFinite(Number(draft.longitude)) &&
    Math.abs(Number(draft.latitude)) <= 90 &&
    Math.abs(Number(draft.longitude)) <= 180
      ? { latitude: Number(draft.latitude), longitude: Number(draft.longitude) }
      : null;
  const authorized = Boolean(
    selected &&
    (copy ||
      (selected.is_active &&
        data?.configuration.can_edit_properties &&
        ["mapped", "unmapped", "rejected", "invalid"].includes(
          selected.locationState,
        ))),
  );
  async function save(locally: boolean) {
    if (
      !selected ||
      !position ||
      !authorized ||
      !review ||
      conflict ||
      busyRef.current ||
      !current()
    )
      return;
    busyRef.current = true;
    draft.positionRequest.current++;
    setBusy(true);
    setMessage("");
    try {
      operation.current ??= crypto.randomUUID();
      if (locally) {
        if (!copy) {
          const prepared = await unlockOfflineSnapshot(pin);
          if (!current()) return;
          if (!prepared.housingUnits?.some((row) => row.id === selected.id))
            throw new Error("Property is not prepared for local saving.");
        }
        const command = prepareLocationCommand({
          operationId: operation.current,
          housingUnit: selected.id,
          expectedLocation: selected.currentRevisionId,
          latitude: position.latitude,
          longitude: position.longitude,
          source: draft.source,
          accuracy: draft.accuracy,
          collectionMethod: copy
            ? draft.collectionMethod
            : draft.collectionMethod.replace("Offline ", ""),
          queuedAt: new Date().toISOString(),
        });
        await queueLocationCommand(pin, command);
        if (!current()) return;
        if (
          copy &&
          !copy.onQueued({
            ...copy.snapshot,
            queuedLocations: [
              ...(copy.snapshot.queuedLocations ?? []),
              command,
            ],
          })
        )
          return;
        setMessage(
          "Saved locally / Pending synchronization / Unverified. Database upload is not confirmed.",
        );
      } else {
        const saved = await savePropertyLocation(
          { ...selected, is_active: selected.is_active === true },
          position,
          draft.source,
          draft.accuracy,
          draft.collectionMethod.replace("Offline ", ""),
          operation.current,
        );
        if (!current()) return;
        setData((value) =>
          value
            ? {
                ...value,
                locations: [
                  ...(value.locations ?? []).filter(
                    (row) => row.housing_unit !== selected.id,
                  ),
                  saved,
                ],
              }
            : value,
        );
        setMessage(
          "Uploaded to database / Unverified. Staff verification is still required.",
        );
      }
      setReview(false);
      draft.reset();
      operation.current = null;
    } catch (failure) {
      if (current()) {
        if (axios.isAxiosError(failure) && failure.response?.status === 409)
          setConflictIds((value) => new Set(value).add(selected.id));
        setMessage(
          axios.isAxiosError(failure) && failure.response?.status === 409
            ? "Revision conflict. Keep this draft for review in the full property workspace; refresh before another attempt."
            : "Location was not confirmed. Check access, source, coordinates and PIN. Keep this draft for review.",
        );
      }
    } finally {
      busyRef.current = false;
      if (current()) {
        setBusy(false);
        setPin("");
      }
    }
  }
  const changed = () => {
    setReview(false);
    operation.current = null;
    setMessage("");
  };
  const directory = (
    <div className="mobile-property-list">
      {error && (
        <>
          <p role="alert">{error}</p>
          <button onClick={() => setReload((value) => value + 1)}>
            Retry property directory
          </button>
        </>
      )}
      {!data && !copy && !error && (
        <p role="status">Loading authorized properties...</p>
      )}
      {(data || copy) && !visible.length && (
        <p>No properties match. No records have been inferred.</p>
      )}
      {visible.map((row) => (
        <button
          key={row.id}
          className="mobile-property-card"
          onClick={() => {
            select(row.id);
            if (tab === "properties") onTab("map", row.id);
          }}
        >
          <strong>{row.reference}</strong>
          <span>
            {row.label} {row.house_number && `/ House ${row.house_number}`}
          </span>
          <small>
            {row.locationState} /{" "}
            {row.location?.verification_status ?? "Verification unavailable"}
          </small>
        </button>
      ))}
    </div>
  );
  return (
    <section className="field-capture" aria-label="Field capture session">
      <div className="mobile-search">
        <Search size={18} />
        <label className="sr-only" htmlFor="field-search">
          Search properties
        </label>
        <input
          id="field-search"
          placeholder="Property, house number or label"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <details>
          <summary aria-label="Property filters">Filters</summary>
          <label>
            <input
              type="checkbox"
              checked={unmapped}
              onChange={(event) => setUnmapped(event.target.checked)}
            />
            Unmapped only
          </label>
        </details>
      </div>
      {tab === "properties" ? (
        <section className="mobile-scroll-pane">
          <h1>Properties</h1>
          {directory}
          <p>
            Select Map, then choose a property to start capture. Switching tabs
            clears the prior selection.
          </p>
        </section>
      ) : (
        <>
          <div className="field-map-stage">
            <GeographicMap
              configuration={configuration}
              provider={
                copy
                  ? undefined
                  : configuration.providers.find(
                      (provider) =>
                        provider.id === "street" &&
                        provider.url ===
                          "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
                    )
              }
              households={EMPTY}
              selected={undefined}
              draft={position}
              draftAccuracyM={draft.accuracy ? Number(draft.accuracy) : null}
              editing={authorized && !busy}
              boundary={boundary}
              boundaryFocus={boundary ? 1 : 0}
              onSelect={() => {}}
              onPosition={(value) => {
                if (busyRef.current || !current()) return;
                draft.selectMapPosition(value);
                changed();
              }}
              onTileError={() => setTileError(true)}
              onMapReady={setMap}
              renderOverlay={render}
              mapLabel="Mobile Payahan field map"
            />
            <div className="field-map-context">
              <span>
                {copy ? "Prepared offline copy" : "Authorized property map"}
              </span>
              <span>
                {boundary
                  ? boundaryLabel(boundary.metadata)
                  : boundaryError || "Loading indicative boundary"}
              </span>
            </div>
            <div className="field-floating-controls">
              <button
                aria-label="Reset barangay boundary"
                disabled={!boundary || !map}
                onClick={() => {
                  if (map && boundary)
                    map.fitBounds(L.geoJSON(boundary).getBounds(), {
                      padding: [20, 20],
                    });
                }}
              >
                <MapPinned size={21} />
              </button>
              <button
                aria-label="Capture GPS location"
                disabled={!authorized || busy}
                onClick={() => {
                  changed();
                  draft.proposeDevicePosition();
                }}
              >
                <LocateFixed size={22} />
              </button>
            </div>
            {tileError && (
              <p className="field-map-notice" role="status">
                Street tiles unavailable. Boundary and coordinate capture remain
                available.
              </p>
            )}
            <a
              className="field-attribution"
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noreferrer"
            >
              {copy
                ? "Local boundary / no street tiles"
                : "© OpenStreetMap contributors"}
            </a>
          </div>
          <section
            className={`field-bottom-sheet ${expanded || review ? "is-expanded" : ""}${manual && !review ? " is-manual-capture" : ""}${selected ? " has-property" : ""}${position ? " has-draft" : ""}${review ? " is-reviewing" : ""}`}
            aria-label="Selected field property"
          >
            <button
              className="sheet-handle"
              aria-label="Expand property details"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              <span />
            </button>
            <div className="field-sheet-heading">
              <div>
                <small>
                  {selected ? "PHYSICAL PROPERTY" : "READY FOR FIELD WORK"}
                </small>
                <h1>{selected?.reference ?? "Select a property"}</h1>
              </div>
              <button
                className="field-subtle"
                onClick={() => setExpanded(!expanded)}
              >
                Choose
              </button>
            </div>
            {expanded && <div className="sheet-directory">{directory}</div>}
            {expanded && boundary && (
              <details className="field-boundary-provenance">
                <summary>Boundary source and limitations</summary>
                <p>
                  {boundaryLabel(boundary.metadata)} /{" "}
                  {boundary.metadata.boundary_version}
                </p>
                <p>
                  {boundary.metadata.source_agency} /{" "}
                  {boundary.metadata.licence}
                </p>
                <a
                  href={boundary.metadata.source_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  Dataset provenance
                </a>
                <p>
                  Teal: verified. Amber: unverified. Selected property: blue.
                  Authoritative validation uses separate server evidence.
                </p>
              </details>
            )}
            {selected ? (
              <>
                <p className="field-state-line">
                  {conflict
                    ? "Revision conflict"
                    : position
                      ? "Unsaved draft / Unverified"
                      : `${selected.locationState} / ${selected.location?.verification_status ?? "Verification unavailable"}`}
                  {draft.accuracy && ` / Accuracy ±${draft.accuracy} m`}
                  {!position &&
                    selected.location?.accuracy_m != null &&
                    ` / Recorded accuracy ${selected.location.accuracy_m} m`}
                </p>
                {conflict && !copy && (
                  <section
                    className="panel"
                    aria-label="Mobile location conflict review"
                  >
                    <h2>Review changed property location</h2>
                    <p>
                      Proposed point:{" "}
                      {position
                        ? `${position.latitude}, ${position.longitude}`
                        : "No draft"}
                      . Expected revision:{" "}
                      {selected.currentRevisionId ?? "none"}.
                    </p>
                    {comparison === "unavailable" ? (
                      <p role="alert">
                        Current database point unavailable. Keep this draft
                        until access is restored.
                      </p>
                    ) : (
                      comparison && (
                        <p>
                          Current database point:{" "}
                          {revisionCoordinates(comparison.revision)}. Revision:{" "}
                          {comparison.revision?.id ?? "none"}. Current
                          revisions: {comparison.count}.
                        </p>
                      )
                    )}
                    <button
                      disabled={busy || comparing || !serverReachable}
                      onClick={async () => {
                        const request = ++comparisonRequest.current;
                        setComparing(true);
                        try {
                          const result = await loadCurrentPropertyLocation(
                            selected.id,
                          );
                          if (
                            current() &&
                            request === comparisonRequest.current
                          )
                            setComparison(result);
                        } catch {
                          if (
                            current() &&
                            request === comparisonRequest.current
                          )
                            setComparison("unavailable");
                        } finally {
                          if (
                            current() &&
                            request === comparisonRequest.current
                          )
                            setComparing(false);
                        }
                      }}
                    >
                      {comparing
                        ? "Reading current location..."
                        : "Compare current database location"}
                    </button>
                    <Link to={propertyMapUrl(selected.id)}>
                      Review conflict in full property workspace
                    </Link>
                    <button
                      disabled={busy || comparing}
                      onClick={() => {
                        draft.reset();
                        operation.current = null;
                        comparisonRequest.current++;
                        setComparison(null);
                        setConflictIds((value) => {
                          const next = new Set(value);
                          next.delete(selected.id);
                          return next;
                        });
                        setReview(false);
                        setPin("");
                        setMessage("");
                        setReload((value) => value + 1);
                      }}
                    >
                      Discard draft and reload property
                    </button>
                    <p>
                      Comparison does not overwrite either point. After
                      discarding, review the refreshed property and capture a
                      new draft explicitly.
                    </p>
                  </section>
                )}
                {expanded && (
                  <div className="field-property-details">
                    <p>
                      House number:{" "}
                      {selected.house_number || "Not prepared or recorded"} /{" "}
                      {PROPERTY_TYPES[selected.property_type] ??
                        "Type unavailable"}
                    </p>
                    <p>Purok: {selected.purok_sitio || "Unavailable"}</p>
                    {copy ? (
                      <p>
                        Household links and saved coordinates are not included
                        in the prepared copy.
                      </p>
                    ) : (
                      selected.households.map((household) => (
                        <Link
                          key={household.id}
                          to={`/households/${household.id}`}
                        >
                          View Household / {household.reference}
                        </Link>
                      ))
                    )}
                    <Link to={`/housing/${selected.id}`}>
                      View Property when connected
                    </Link>
                  </div>
                )}
                <p
                  className={`field-property-summary-line${expanded ? " is-visible" : ""}`}
                >
                  House {selected.house_number || "number unavailable"} /{" "}
                  {PROPERTY_TYPES[selected.property_type] ?? "Type unavailable"}
                  {selected.purok_sitio ? ` / ${selected.purok_sitio}` : ""}
                  {copy
                    ? " / Household links not prepared"
                    : ` / ${selected.households.length} household links`}
                </p>
                {!authorized && (
                  <p role="status">
                    Location capture unavailable for this property or account.
                  </p>
                )}
                {position && authorized && !review && (
                  <button
                    className="field-primary-review"
                    disabled={busy}
                    onClick={() => {
                      setReview(true);
                      setExpanded(false);
                    }}
                  >
                    Review location
                  </button>
                )}
                {authorized && (
                  <div className="field-capture-actions">
                    <button
                      disabled={busy}
                      onClick={() => {
                        changed();
                        draft.proposeDevicePosition();
                      }}
                    >
                      <LocateFixed size={18} />
                      Capture GPS location
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => {
                        changed();
                        setManual(true);
                        setReview(false);
                        setExpanded(false);
                      }}
                    >
                      Set location manually
                    </button>
                  </div>
                )}

                {copy ? (
                  <p className="field-hint" role="status">
                    Geographic validation requires a connection to the barangay
                    server. Offline coordinates remain unvalidated.
                  </p>
                ) : position || review ? (
                  <p className="field-hint" role="status">
                    Save and synchronize this draft before requesting
                    authoritative geographic validation.
                  </p>
                ) : (
                  <GeographicValidationPanel
                    key={`gv-mobile-${selected.id}-${selected.currentRevisionId ?? "none"}`}
                    locationId={selected.currentRevisionId}
                    enabled={configuration.gis_enabled}
                    active={selected.is_active === true}
                    online={serverReachable}
                    disabled={busy || conflict}
                  />
                )}
                {manual && !review && (
                  <p className="field-hint">
                    Tap the house on the map, drag its pin, or enter known
                    coordinates below. Manual changes clear GPS accuracy.
                  </p>
                )}
                {(manual || review) && (
                  <div className="field-review-form">
                    <div className="coordinate-pair">
                      <label>
                        Latitude
                        <input
                          type="number"
                          step="any"
                          value={draft.latitude}
                          disabled={busy}
                          onChange={(event) => {
                            setManual(true);
                            draft.editCoordinate(
                              event.target.value,
                              draft.setLatitude,
                            );
                            changed();
                          }}
                        />
                      </label>
                      <label>
                        Longitude
                        <input
                          type="number"
                          step="any"
                          value={draft.longitude}
                          disabled={busy}
                          onChange={(event) => {
                            setManual(true);
                            draft.editCoordinate(
                              event.target.value,
                              draft.setLongitude,
                            );
                            changed();
                          }}
                        />
                      </label>
                    </div>
                    <label>
                      Location source
                      <input
                        value={draft.source}
                        maxLength={200}
                        disabled={busy}
                        onChange={(event) => {
                          setManual(true);
                          draft.setSource(event.target.value);
                          changed();
                        }}
                      />
                    </label>
                    <p>
                      Reported accuracy:{" "}
                      {draft.accuracy ? `${draft.accuracy} m` : "Unknown"} /
                      Unverified
                    </p>
                    <p>
                      Indicative boundary only. Save the location before
                      requesting authoritative validation.
                    </p>
                  </div>
                )}
                {review && (
                  <div className="field-save-actions">
                    {!copy && (
                      <button
                        disabled={busy || conflict || !draft.source.trim()}
                        onClick={() => void save(false)}
                      >
                        Save location
                      </button>
                    )}
                    <label>
                      Offline app PIN
                      <input
                        type="password"
                        inputMode="numeric"
                        autoComplete="new-password"
                        value={pin}
                        onChange={(event) => setPin(event.target.value)}
                        maxLength={16}
                      />
                    </label>
                    <button
                      disabled={
                        busy ||
                        conflict ||
                        !draft.source.trim() ||
                        pin.length < 8
                      }
                      onClick={() => void save(true)}
                    >
                      {copy ? "Save location" : "Save encrypted local copy"}
                    </button>
                    <small>
                      Local saving requires a prepared copy containing this
                      property. Sync is explicit.
                    </small>
                  </div>
                )}
              </>
            ) : (
              <p>
                Choose a property above to capture GPS or place a pin.{" "}
                {copy
                  ? "Only prepared identifiers are available offline."
                  : error || "No location is saved automatically."}
              </p>
            )}
            {draft.gpsStatus && (
              <p
                className={`field-feedback ${/denied|invalid|timed out|could not/i.test(draft.gpsStatus) ? "is-error" : ""}`}
                role="status"
              >
                {draft.gpsStatus}
              </p>
            )}
            {message && (
              <p
                className={`field-feedback ${
                  message ===
                  "Saved locally / Pending synchronization / Unverified. Database upload is not confirmed."
                    ? "is-pending"
                    : message ===
                        "Uploaded to database / Unverified. Staff verification is still required."
                      ? "is-success"
                      : /Revision conflict|not confirmed/.test(message)
                        ? "is-error"
                        : ""
                }`}
                role={
                  message !==
                    "Saved locally / Pending synchronization / Unverified. Database upload is not confirmed." &&
                  /Revision conflict|not confirmed/.test(message)
                    ? "alert"
                    : "status"
                }
              >
                {message}
              </p>
            )}
            {conflict && (
              <Link to={`/gis/properties?property=${selectedId}`}>
                Review revision conflict in full workspace
              </Link>
            )}
            {copy && (
              <p className="field-queue-status">
                {copy.snapshot.queuedLocations?.length ?? 0} pending
                synchronization <button onClick={copy.lock}>Lock copy</button>
              </p>
            )}
          </section>
        </>
      )}
    </section>
  );
}
