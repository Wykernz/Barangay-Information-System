import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import L from "leaflet";
import axios from "axios";
import GeographicMap from "./GeographicMap";
import { loadRegistryBreakdown, type RegistryBreakdown } from "./dashboard";
import { boundaryLabel, parseBoundary, type Boundary } from "./boundary";
import {
  boundaryStatusLabel,
  loadBoundaryStatus,
  type BoundaryStatus,
} from "./boundaryStatus";
import {
  buildProperties,
  filterProperties,
  loadCurrentPropertyLocation,
  loadPropertyData,
  loadServerPropertySummary,
  PROPERTY_TYPES,
  propertySummary,
  revisionCoordinates,
  savePropertyLocation,
  verifyPropertyLocation,
  type CurrentPropertyLocation,
  type PropertyData,
  type ServerPropertySummary,
} from "./properties";
import { outsideMask, renderPropertyLayer } from "./propertyLayer";
import PropertyRelations from "./PropertyRelations";
import PropertyLocationHistory from "./PropertyLocationHistory";
import type { Position } from "./api";
import { prepareLocationCommand } from "../../pwa/locationCommand";
import { queueLocationCommand } from "../../pwa/offlineVault";
import GeographicValidationStatus from "./GeographicValidationStatus";
import GeographicValidationPanel from "./GeographicValidationPanel";
import "./properties.css";

const ignore = () => {};
const emptyHouseholds: never[] = [];
function CountBreakdown({
  title,
  rows,
}: {
  title: string;
  rows: Record<string, number>;
}) {
  return (
    <div>
      <h3>{title}</h3>
      {Object.keys(rows).length ? (
        <dl>
          {Object.entries(rows).map(([label, count]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{count}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p>No records in this category.</p>
      )}
    </div>
  );
}
export default function PropertyExplorer() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("property");
  const [data, setData] = useState<PropertyData | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [boundary, setBoundary] = useState<Boundary | null>(null);
  const [boundaryError, setBoundaryError] = useState("");
  const [authoritativeBoundary, setAuthoritativeBoundary] =
    useState<BoundaryStatus | null>(null);
  const [authoritativeBoundaryError, setAuthoritativeBoundaryError] =
    useState(false);
  const [map, setMap] = useState<L.Map | null>(null);
  const [streetVisible, setStreetVisible] = useState(true);
  const [tileError, setTileError] = useState(false);
  const [clusters, setClusters] = useState(true);
  const [mask, setMask] = useState(false);
  const [clusterIds, setClusterIds] = useState<string[]>([]);
  const [filters, setFilters] = useState({
    search: "",
    status: "all",
    type: "all",
    purok: "all",
    location: "all",
    linked: "all",
  });
  const container = useRef<HTMLDivElement>(null);
  const [fullscreenError, setFullscreenError] = useState("");
  const [positionStatus, setPositionStatus] = useState("");
  const positionRequest = useRef(0);
  const deviceLayer = useRef<L.LayerGroup | null>(null);
  const [loadedAt, setLoadedAt] = useState("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Position | null>(null);
  const [source, setSource] = useState("");
  const [accuracy, setAccuracy] = useState("");
  const [collectionMethod, setCollectionMethod] = useState(
    "Staff map selection",
  );
  const [latitudeInput, setLatitudeInput] = useState("");
  const [longitudeInput, setLongitudeInput] = useState("");
  const [coordinateError, setCoordinateError] = useState("");
  const [gpsStatus, setGpsStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [queuePin, setQueuePin] = useState("");
  const [saveError, setSaveError] = useState("");
  const [conflictReview, setConflictReview] = useState<
    | { state: "loaded"; snapshot: CurrentPropertyLocation }
    | { state: "unavailable" }
    | null
  >(null);
  const [verificationConflictRevision, setVerificationConflictRevision] =
    useState<string | null>(null);
  const conflictRequest = useRef(0);
  const [saveMessage, setSaveMessage] = useState("");
  const [serverSummary, setServerSummary] =
    useState<ServerPropertySummary | null>(null);
  const [serverSummaryError, setServerSummaryError] = useState(false);
  const [registryBreakdown, setRegistryBreakdown] =
    useState<RegistryBreakdown | null>(null);
  const [registryBreakdownError, setRegistryBreakdownError] = useState(false);
  useEffect(() => {
    setPositionStatus("");
    return () => {
      positionRequest.current++;
      deviceLayer.current?.remove();
      deviceLayer.current = null;
    };
  }, [map]);
  function showPosition() {
    if (!map) return;
    if (!navigator.geolocation) {
      setPositionStatus("Device location is unavailable in this browser.");
      return;
    }
    const request = ++positionRequest.current;
    deviceLayer.current?.remove();
    deviceLayer.current = null;
    setPositionStatus("Requesting a one-time device position…");
    try {
      navigator.geolocation.getCurrentPosition(
        (value) => {
          if (request !== positionRequest.current) return;
          const { latitude, longitude, accuracy } = value.coords;
          if (
            ![latitude, longitude, accuracy].every(Number.isFinite) ||
            Math.abs(latitude) > 90 ||
            Math.abs(longitude) > 180 ||
            accuracy < 0
          ) {
            setPositionStatus(
              "Device position was invalid. No location was displayed or saved.",
            );
            return;
          }
          deviceLayer.current?.remove();
          deviceLayer.current = L.layerGroup().addTo(map);
          L.circle([latitude, longitude], {
            radius: accuracy,
            color: "#245dba",
            fillOpacity: 0.08,
          }).addTo(deviceLayer.current);
          L.circleMarker([latitude, longitude], {
            radius: 7,
            color: "#245dba",
          }).addTo(deviceLayer.current);
          map.setView([latitude, longitude], 16);
          setPositionStatus(
            `Device position displayed with browser-estimated accuracy ±${Math.round(accuracy)} m. View only; no property coordinates were saved.`,
          );
        },
        (failure) => {
          if (request === positionRequest.current)
            setPositionStatus(
              failure.code === 1
                ? "Location permission was denied. Manual map browsing remains available."
                : "Device location could not be obtained or timed out. Retry or browse the map manually.",
            );
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
      );
    } catch {
      if (request === positionRequest.current)
        setPositionStatus(
          "Device location could not be requested. Browse the map manually.",
        );
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError("");
    setBoundary(null);
    setBoundaryError("");
    setAuthoritativeBoundary(null);
    setAuthoritativeBoundaryError(false);
    setTileError(false);
    setClusterIds([]);
    setServerSummary(null);
    setServerSummaryError(false);
    setRegistryBreakdown(null);
    setRegistryBreakdownError(false);
    void loadPropertyData(controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setData(value);
        setLoadedAt(
          new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila" }),
        );
        if (value.configuration.gis_enabled) {
          void loadBoundaryStatus(controller.signal)
            .then((status) => {
              if (!controller.signal.aborted) setAuthoritativeBoundary(status);
            })
            .catch(() => {
              if (!controller.signal.aborted)
                setAuthoritativeBoundaryError(true);
            });
          void loadServerPropertySummary(controller.signal)
            .then((summary) => {
              if (!controller.signal.aborted) setServerSummary(summary);
            })
            .catch(() => {
              if (!controller.signal.aborted) setServerSummaryError(true);
            });
          void loadRegistryBreakdown(controller.signal)
            .then((breakdown) => {
              if (!controller.signal.aborted) setRegistryBreakdown(breakdown);
            })
            .catch(() => {
              if (!controller.signal.aborted) setRegistryBreakdownError(true);
            });
        }
        return fetch(value.configuration.boundary_url, {
          signal: controller.signal,
        })
          .then((response) => {
            if (!response.ok) throw new Error("Boundary unavailable");
            return response.json();
          })
          .then((value) => {
            if (!controller.signal.aborted) setBoundary(parseBoundary(value));
          })
          .catch(() => {
            if (!controller.signal.aborted)
              setBoundaryError(
                "Boundary unavailable. No outline or outside-area mask has been inferred.",
              );
          });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError(
            "Property records could not be loaded. Check your staff permissions and server connection, then retry.",
          );
      });
    return () => controller.abort();
  }, [refresh]);
  const properties = useMemo(() => (data ? buildProperties(data) : []), [data]);
  const visible = useMemo(
    () => filterProperties(properties, filters),
    [properties, filters],
  );
  const summary = useMemo(
    () => propertySummary(properties, data?.locations !== null),
    [properties, data],
  );
  const selected = properties.find((row) => row.id === selectedId);
  const selectedRevision = data?.locations?.find(
    (revision) => revision.id === selected?.currentRevisionId,
  );
  const draftMatchesInput = Boolean(
    draft &&
    latitudeInput.trim() &&
    longitudeInput.trim() &&
    Number(latitudeInput) === draft.latitude &&
    Number(longitudeInput) === draft.longitude,
  );
  useEffect(() => {
    setEditing(false);
    setDraft(null);
    setSource("");
    setAccuracy("");
    setCollectionMethod("Staff map selection");
    setLatitudeInput("");
    setLongitudeInput("");
    setCoordinateError("");
    setSaveError("");
    setConflictReview(null);
    setVerificationConflictRevision(null);
    conflictRequest.current++;
    setSaveMessage("");
    setGpsStatus("");
    positionRequest.current++;
  }, [selectedId]);
  function useDevicePosition() {
    if (!navigator.geolocation) {
      setGpsStatus("Device location is unavailable in this browser.");
      return;
    }
    const request = ++positionRequest.current;
    setGpsStatus("Requesting a one-time device position...");
    try {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          if (request !== positionRequest.current) return;
          const { latitude, longitude, accuracy: reportedAccuracy } = coords;
          if (
            ![latitude, longitude, reportedAccuracy].every(Number.isFinite) ||
            Math.abs(latitude) > 90 ||
            Math.abs(longitude) > 180 ||
            reportedAccuracy < 0
          ) {
            setGpsStatus("Invalid device position. No draft was changed.");
            return;
          }
          setDraft({ latitude, longitude });
          setLatitudeInput(String(latitude));
          setLongitudeInput(String(longitude));
          setCoordinateError("");
          setCollectionMethod("Browser device position");
          setSource("Browser device position");
          setAccuracy(String(reportedAccuracy));
          setGpsStatus(
            "Device position proposed. Review its coordinates and accuracy before saving as unverified.",
          );
        },
        (failure) => {
          if (request !== positionRequest.current) return;
          setGpsStatus(
            failure.code === 1
              ? "Location permission denied. Choose a point on the map instead."
              : "Device position unavailable or timed out. Choose a point on the map instead.",
          );
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
      );
    } catch {
      if (request === positionRequest.current)
        setGpsStatus(
          "Device position could not be requested. Choose a point on the map instead.",
        );
    }
  }
  function previewCoordinates() {
    const latitude = Number(latitudeInput.trim());
    const longitude = Number(longitudeInput.trim());
    if (
      !latitudeInput.trim() ||
      !longitudeInput.trim() ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    ) {
      setCoordinateError(
        "Enter valid latitude (-90 to 90) and longitude (-180 to 180).",
      );
      return;
    }
    positionRequest.current++;
    setDraft({ latitude, longitude });
    setCollectionMethod("Staff coordinate entry");
    setGpsStatus("");
    setAccuracy("");
    setCoordinateError("");
    if (source === "Browser device position") setSource("");
  }
  async function readConflict(propertyId: string, request: number) {
    try {
      const snapshot = await loadCurrentPropertyLocation(propertyId);
      if (request === conflictRequest.current)
        setConflictReview({ state: "loaded", snapshot });
    } catch {
      if (request === conflictRequest.current)
        setConflictReview({ state: "unavailable" });
    }
  }
  async function saveLocation() {
    if (
      !selected ||
      !draft ||
      !draftMatchesInput ||
      saving ||
      conflictReview ||
      !source.trim()
    )
      return;
    const request = ++conflictRequest.current;
    setVerificationConflictRevision(null);
    setSaving(true);
    setSaveError("");
    setSaveMessage("");
    try {
      await savePropertyLocation(
        selected,
        draft,
        source,
        accuracy,
        collectionMethod,
      );
      if (request !== conflictRequest.current) return;
      positionRequest.current++;
      setGpsStatus("");
      setEditing(false);
      setDraft(null);
      setSource("");
      setAccuracy("");
      setCollectionMethod("Staff map selection");
      setLatitudeInput("");
      setLongitudeInput("");
      setSaveMessage(
        "Property location saved. Verification is still required.",
      );
      setRefresh((value) => value + 1);
    } catch (failure) {
      if (request !== conflictRequest.current) return;
      if (axios.isAxiosError(failure) && failure.response?.status === 409) {
        setSaveError(
          "Location changed. Review the current database revision before starting a new correction.",
        );
        await readConflict(selected.id, request);
      } else {
        setSaveError(
          "Location was not saved. Check permissions, source, accuracy and connection.",
        );
      }
    } finally {
      setSaving(false);
    }
  }
  async function saveForUpload() {
    if (!selected || !draft || !draftMatchesInput || saving || conflictReview)
      return;
    setSaving(true);
    setSaveError("");
    setSaveMessage("");
    try {
      const command = prepareLocationCommand({
        operationId: crypto.randomUUID(),
        housingUnit: selected.id,
        expectedLocation: selected.currentRevisionId,
        longitude: draft.longitude,
        latitude: draft.latitude,
        source,
        collectionMethod,
        accuracy,
        queuedAt: new Date().toISOString(),
      });
      await queueLocationCommand(queuePin, command);
      setQueuePin("");
      setSaveMessage(
        "Encrypted location queued. Reconnect and upload it from Field workspace; it is not yet in the database.",
      );
      setEditing(false);
      setDraft(null);
    } catch (failure) {
      setSaveError(
        failure instanceof Error
          ? failure.message
          : "Location could not be queued.",
      );
    } finally {
      setSaving(false);
    }
  }
  async function verifyLocation() {
    if (!selected?.location || saving || conflictReview) return;
    const request = ++conflictRequest.current;
    setVerificationConflictRevision(null);
    setSaving(true);
    setSaveError("");
    setSaveMessage("");
    try {
      await verifyPropertyLocation(selected.location.id);
      if (request !== conflictRequest.current) return;
      setSaveMessage("Current property location verified.");
      setRefresh((value) => value + 1);
    } catch (failure) {
      if (request !== conflictRequest.current) return;
      if (axios.isAxiosError(failure) && failure.response?.status === 409) {
        setVerificationConflictRevision(selected.location.id);
        setSaveError(
          "Location changed. Review the current database revision before verifying again.",
        );
        await readConflict(selected.id, request);
      } else {
        setSaveError(
          "Location could not be verified. Check permissions and connection.",
        );
      }
    } finally {
      setSaving(false);
    }
  }
  /* GIS-03B panel controls */
  const cancelLocationEdit = useCallback(() => {
    if (saving) return;

    if (
      editing &&
      !window.confirm("Discard this unsaved location correction?")
    ) {
      return;
    }

    positionRequest.current++;
    conflictRequest.current++;

    if (conflictReview) {
      setRefresh((value) => value + 1);
    }

    setConflictReview(null);
    setVerificationConflictRevision(null);
    setSaveError("");
    setGpsStatus("");
    setQueuePin("");
    setEditing(false);
    setDraft(null);
    setSource("");
    setAccuracy("");
    setCollectionMethod("Staff map selection");
    setLatitudeInput("");
    setLongitudeInput("");
    setCoordinateError("");
  }, [saving, editing, conflictReview]);

  const select = useCallback(
    (id: string) => {
      if (saving || id === selectedId) return;

      if (
        editing &&
        !window.confirm(
          "Discard this unsaved correction and select another property?",
        )
      ) {
        return;
      }

      positionRequest.current++;
      conflictRequest.current++;
      setQueuePin("");

      if (conflictReview) {
        setRefresh((value) => value + 1);
      }

      setParams({ property: id });
      setClusterIds([]);
    },
    [saving, editing, selectedId, conflictReview, setParams],
  );

  const closePropertyDetails = useCallback(() => {
    if (saving) return;

    if (
      editing &&
      !window.confirm(
        "Discard this unsaved correction and close property details?",
      )
    ) {
      return;
    }

    positionRequest.current++;
    conflictRequest.current++;
    setQueuePin("");
    setClusterIds([]);

    if (conflictReview) {
      setRefresh((value) => value + 1);
    }

    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("property");
      return next;
    });
  }, [saving, editing, conflictReview, setParams]);
  const render = useCallback(
    (instance: L.Map) =>
      renderPropertyLayer(instance, {
        rows: visible,
        selectedId,
        clustering: clusters,
        onSelect: select,
        onCluster: setClusterIds,
      }),
    [visible, selectedId, clusters, select],
  );
  useEffect(() => {
    if (!map || !boundary || !mask) return;
    const layer = L.geoJSON(outsideMask(boundary), {
      interactive: false,
      style: {
        fillColor: "#1a2938",
        fillOpacity: 0.28,
        fillRule: "evenodd",
        stroke: false,
      },
    }).addTo(map);
    return () => {
      layer.remove();
    };
  }, [map, boundary, mask]);
  const fittedMap = useRef<L.Map | null>(null);

  useEffect(() => {
    if (!map || !boundary || fittedMap.current === map) return;

    fittedMap.current = map;

    if (!selectedId) {
      const bounds = L.geoJSON(boundary).getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [24, 24], maxZoom: 18 });
      }
    }
  }, [map, boundary, selectedId]);
  useEffect(() => {
    if (map && selected?.location)
      map.setView(
        [selected.location.latitude, selected.location.longitude],
        18,
      );
  }, [map, selected?.id, selected?.location?.id]);
  async function fullscreen() {
    setFullscreenError("");
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (container.current?.requestFullscreen)
        await container.current.requestFullscreen();
      else throw new Error("unsupported");
      map?.invalidateSize();
    } catch {
      setFullscreenError(
        "Fullscreen is unavailable in this browser. The map remains usable below.",
      );
    }
  }
  const metrics = [
    ["Physical properties", summary.total],
    ["Geotagged properties", summary.recorded],
    ["Without recorded locations", summary.unmapped],
    [
      "Geographic coverage",
      summary.recordedPercent === null ? null : summary.recordedPercent + "%",
    ],
  ];
  const additionalMetrics = [
    ["Verified locations", summary.verified],
    ["Unverified locations", summary.pending],
    ["Active properties", summary.active],
    ["Linked households", summary.households],
    ["Without household links", summary.withoutHousehold],
    ["Mapped properties", summary.mapped],
    ["Unmapped properties", summary.unmapped],

    ["Rejected locations", summary.rejected],
    ["Location records needing review", summary.review],
  ];
  return (
    <div
      className={`property-explorer${selected ? " has-selection" : ""}${selectedId && !selected ? " has-requested-selection" : ""}${clusterIds.length ? " has-marker-group" : ""}`}
    >
      <header className="gis-command-header">
        <div>
          <p className="eyebrow">BARANGAY PAYAHAN / GEOGRAPHIC INFORMATION</p>
          <h1>Property map</h1>
          <span className="muted">Calbayog City, Samar</span>
        </div>
        <div className="gis-header-actions">
          <span className="gis-connection" role="status">
            {online
              ? "Browser online / server checked on request"
              : "Offline / prepared capture available"}
          </span>
          <button
            className="secondary"
            onClick={() => setRefresh((v) => v + 1)}
          >
            Refresh properties
          </button>
          <Link to="/field/map" className="gis-action-link">
            Fieldwork map
          </Link>
          <Link to="/gis">Household map</Link>
        </div>
      </header>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p role="status">Loading database property records…</p>
      ) : (
        <>
          <details className="gis-coverage-summary">
            <summary>Mapping summary</summary>
            <section
              className="property-metrics"
              aria-label="Database GIS summary"
            >
              {metrics.map(([label, value]) => (
                <div key={String(label)}>
                  <span>{label}</span>
                  <strong>{value ?? "Unavailable"}</strong>
                </div>
              ))}
            </section>
          </details>
          {data.configuration.gis_enabled && (
            <p className="gis-availability" role="status">
              {authoritativeBoundary
                ? boundaryStatusLabel(authoritativeBoundary)
                : authoritativeBoundaryError
                  ? "Authoritative boundary status unavailable for this account or connection."
                  : "Checking authoritative boundary status…"}{" "}
              The displayed map outline remains indicative and is separate from
              the server's approved boundary.
            </p>
          )}
          {(!data.configuration.gis_enabled || data.locationError) && (
            <p className="gis-availability" role="status">
              Location service unavailable. Property records remain available;
              location coverage is unknown.
            </p>
          )}
          {boundaryError && (
            <p className="gis-availability" role="status">
              {boundaryError}
            </p>
          )}
          <div className="gis-working-grid gis-map-first">
            <div className="gis-map-first-directory">
              <section
                className="panel property-filters"
                aria-label="Property filters"
              >
                <label>
                  Search properties
                  <input
                    value={filters.search}
                    onChange={(e) =>
                      setFilters({ ...filters, search: e.target.value })
                    }
                    placeholder="Search properties"
                  />
                </label>
                <details className="gis-extra-filters">
                  <summary>Filters</summary>
                  <div className="gis-extra-filter-grid">
                    <label>
                      Recorded property purok
                      <select
                        value={filters.purok}
                        onChange={(e) =>
                          setFilters({ ...filters, purok: e.target.value })
                        }
                      >
                        <option value="all">All recorded puroks</option>
                        {[
                          ...new Set(
                            properties.map(
                              (row) =>
                                row.purok_sitio?.trim() || "Not recorded",
                            ),
                          ),
                        ]
                          .sort((a, b) => a.localeCompare(b))
                          .map((label) => (
                            <option key={label} value={label}>
                              {label}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      Property status
                      <select
                        value={filters.status}
                        onChange={(e) =>
                          setFilters({ ...filters, status: e.target.value })
                        }
                      >
                        <option value="all">All statuses</option>
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                      </select>
                    </label>
                    <label>
                      Property classification
                      <select
                        value={filters.type}
                        onChange={(e) =>
                          setFilters({ ...filters, type: e.target.value })
                        }
                      >
                        <option value="all">All classifications</option>
                        {Object.entries(PROPERTY_TYPES).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Location status
                      <select
                        value={filters.location}
                        onChange={(e) =>
                          setFilters({ ...filters, location: e.target.value })
                        }
                      >
                        {[
                          "all",
                          "mapped",
                          "unmapped",
                          "verified",
                          "unverified",
                          "rejected",
                          "conflict",
                          "invalid",
                          "unknown",
                        ].map((value) => (
                          <option key={value} value={value}>
                            {value === "all" ? "All locations" : value}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Household links
                      <select
                        value={filters.linked}
                        onChange={(e) =>
                          setFilters({ ...filters, linked: e.target.value })
                        }
                      >
                        <option value="all">All properties</option>
                        <option value="linked">With household links</option>
                        <option value="unlinked">
                          Without household links
                        </option>
                      </select>
                    </label>
                  </div>
                </details>
              </section>
              <section className="panel">
                <h2>Property directory ({visible.length})</h2>
                {visible.length ? (
                  <ul className="property-directory">
                    {visible.map((p) => (
                      <li key={p.id}>
                        <button
                          onClick={() => select(p.id)}
                          aria-pressed={p.id === selectedId}
                          aria-label={`${p.reference} ${p.label}`}
                        >
                          <strong>{p.label || p.reference}</strong>
                          <span>{p.reference}</span>
                        </button>
                        <span>
                          {PROPERTY_TYPES[p.property_type] ?? "Not recorded"} ·{" "}
                          {p.locationState} /{" "}
                          {p.location?.verification_status ?? "Not verified"} /{" "}
                          {p.households.length} household links
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No properties match these filters.</p>
                )}
              </section>
            </div>
            <div ref={container} className="property-map-workspace">
              <div className="toolbar property-map-toolbar">
                <label>
                  <input
                    type="checkbox"
                    checked={streetVisible}
                    onChange={(event) => {
                      setStreetVisible(event.target.checked);
                      setTileError(false);
                    }}
                  />
                  Online street map
                </label>

                <button
                  onClick={() => {
                    if (map && boundary)
                      map.fitBounds(L.geoJSON(boundary).getBounds(), {
                        padding: [24, 24],
                        maxZoom: 18,
                      });
                  }}
                  disabled={!boundary}
                >
                  Fit to barangay
                </button>
                <button onClick={() => void fullscreen()}>Fullscreen</button>
                <button onClick={showPosition} disabled={!map}>
                  My position (view only)
                </button>
                <details className="map-display-options">
                  <summary>Map display options</summary>{" "}
                  <label>
                    <input
                      type="checkbox"
                      checked={clusters}
                      onChange={(e) => setClusters(e.target.checked)}
                    />{" "}
                    Group nearby markers
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={mask && Boolean(boundary)}
                      disabled={!boundary}
                      onChange={(e) => setMask(e.target.checked)}
                    />{" "}
                    Shade outside displayed boundary
                  </label>
                </details>
              </div>
              <GeographicMap
                configuration={data.configuration}
                provider={
                  streetVisible
                    ? data.configuration.providers.find(
                        (p) =>
                          p.id === "street" &&
                          !p.engine &&
                          p.available !== false &&
                          p.url ===
                            "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
                      )
                    : undefined
                }
                households={emptyHouseholds}
                selected={undefined}
                draft={draft}
                draftAccuracyM={
                  collectionMethod === "Browser device position" &&
                  accuracy !== ""
                    ? Number(accuracy)
                    : null
                }
                editing={editing}
                boundary={boundary}
                onSelect={ignore}
                onPosition={(position) => {
                  positionRequest.current++;
                  setGpsStatus("");
                  setAccuracy("");
                  setCollectionMethod("Staff map selection");
                  setLatitudeInput(String(position.latitude));
                  setLongitudeInput(String(position.longitude));
                  setCoordinateError("");
                  if (source === "Browser device position") setSource("");
                  setDraft(position);
                }}
                onTileError={() => setTileError(true)}
                onMapReady={setMap}
                renderOverlay={render}
                mapLabel="Barangay Payahan property map"
              />
              <p className="property-legend">
                <span>
                  <i className="legend-dot verified" />
                  Verified
                </span>
                <span>
                  <i className="legend-dot pending" />
                  Unverified
                </span>
                <span>
                  <i className="legend-dot selected" />
                  Selected
                </span>
                <span>Grouped properties</span>
                <small>
                  No marker: unmapped or unusable location. Groups are
                  navigation aids.
                </small>
              </p>
              <p className="map-boundary-note">
                &copy;{" "}
                <a
                  href="https://www.openstreetmap.org/copyright"
                  target="_blank"
                  rel="noreferrer"
                >
                  OpenStreetMap contributors
                </a>{" "}
                / Online street basemap
              </p>
              {boundary && (
                <p className="map-boundary-note">
                  {boundaryLabel(boundary.metadata)} /{" "}
                  {boundary.metadata.boundary_version} / Indicative only, not
                  geographic validation.
                </p>
              )}
              {tileError && (
                <p role="alert">
                  OpenStreetMap tiles are unavailable. Turn off Online street
                  map to use the boundary alone; coordinates and property
                  records remain available.
                </p>
              )}
              {fullscreenError && <p role="status">{fullscreenError}</p>}
              {positionStatus && <p role="status">{positionStatus}</p>}
            </div>
            <div className="property-directory-layout gis-map-first-details">
              <section
                className="panel"
                aria-label="Selected physical property"
              >
                <div className="gis-details-heading">
                  <p className="eyebrow">PROPERTY DETAILS</p>
                  {(selectedId || clusterIds.length > 0) && (
                    <button
                      type="button"
                      className="secondary gis-close-details"
                      disabled={saving}
                      onClick={closePropertyDetails}
                    >
                      Close
                    </button>
                  )}
                </div>

                {clusterIds.length > 0 && (
                  <section
                    className="gis-nearby-properties"
                    aria-label="Nearby properties"
                  >
                    <h3>{clusterIds.length} nearby properties</h3>
                    <p>Choose a property to inspect.</p>
                    <ul>
                      {clusterIds.map((id) => {
                        const property = properties.find((p) => p.id === id);
                        if (!property) return null;

                        return (
                          <li key={id}>
                            <button
                              type="button"
                              className="secondary"
                              disabled={saving}
                              aria-pressed={selectedId === id}
                              onClick={() => select(id)}
                            >
                              {property.label || property.reference}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}

                <h2>{selected?.label ?? "Select a physical property"}</h2>

                {editing && (
                  <div className="gis-editing-header">
                    <strong>Editing location</strong>
                    <button
                      type="button"
                      className="secondary"
                      disabled={saving}
                      onClick={cancelLocationEdit}
                    >
                      Cancel editing
                    </button>
                  </div>
                )}
                {selected ? (
                  <>
                    <p>
                      {selected.reference} ·{" "}
                      {selected.is_active ? "Active" : "Inactive"}
                    </p>
                    <Link
                      className="gis-property-link"
                      to={`/housing/${selected.id}`}
                    >
                      View full record
                    </Link>
                    {data.configuration.can_edit_properties &&
                      selected.is_active &&
                      ["mapped", "unmapped", "rejected", "invalid"].includes(
                        selected.locationState,
                      ) && (
                        <div className="property-location-editor">
                          {!editing ? (
                            <button
                              disabled={saving}
                              onClick={() => {
                                positionRequest.current++;
                                setCollectionMethod("Staff map selection");
                                setLatitudeInput(
                                  selected.location
                                    ? String(selected.location.latitude)
                                    : "",
                                );
                                setLongitudeInput(
                                  selected.location
                                    ? String(selected.location.longitude)
                                    : "",
                                );
                                setCoordinateError("");
                                setDraft(
                                  selected.location
                                    ? {
                                        latitude: selected.location.latitude,
                                        longitude: selected.location.longitude,
                                      }
                                    : null,
                                );
                                setSaveError("");
                                setEditing(true);
                              }}
                            >
                              {selected.currentRevisionId
                                ? "Update Location"
                                : "Record Location"}
                            </button>
                          ) : (
                            <div>
                              <p>
                                Set the house location using the map, GPS or
                                known coordinates. Review the proposed point and
                                source before saving. The displayed boundary is
                                not a jurisdiction check.
                              </p>

                              <section className="gis-capture-step">
                                <h3>1. Set the house location</h3>
                                <p>
                                  Stand at the house to use GPS, or select its
                                  position directly on the map.
                                </p>
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={saving}
                                  onClick={useDevicePosition}
                                >
                                  Use device GPS
                                </button>
                                {gpsStatus && <p role="status">{gpsStatus}</p>}
                                <p className="gis-capture-hint">
                                  To place a pin manually, click the house
                                  position on the map.
                                </p>
                                <details className="gis-coordinate-entry">
                                  <summary>Enter known coordinates</summary>

                                  <label>
                                    House latitude
                                    <input
                                      type="number"
                                      min="-90"
                                      max="90"
                                      step="any"
                                      value={latitudeInput}
                                      onChange={(event) =>
                                        setLatitudeInput(event.target.value)
                                      }
                                    />
                                  </label>
                                  <label>
                                    House longitude
                                    <input
                                      type="number"
                                      min="-180"
                                      max="180"
                                      step="any"
                                      value={longitudeInput}
                                      onChange={(event) =>
                                        setLongitudeInput(event.target.value)
                                      }
                                    />
                                  </label>
                                  <button
                                    type="button"
                                    className="secondary"
                                    onClick={previewCoordinates}
                                    disabled={saving}
                                  >
                                    Preview typed coordinates
                                  </button>
                                  {coordinateError && (
                                    <p role="alert">{coordinateError}</p>
                                  )}
                                </details>
                              </section>

                              <section className="gis-capture-step">
                                <h3>2. Review the location</h3>
                                <GeographicValidationStatus pending />
                                <p>Collection method: {collectionMethod}</p>
                                <p>
                                  Proposed coordinates:{" "}
                                  {draft
                                    ? `${draft.latitude.toFixed(6)}, ${draft.longitude.toFixed(6)}`
                                    : "Choose a point on the map"}
                                </p>
                                <label>
                                  Location source
                                  <input
                                    value={source}
                                    onChange={(event) =>
                                      setSource(event.target.value)
                                    }
                                    maxLength={200}
                                  />
                                </label>
                                <label>
                                  Accuracy in meters (optional)
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={accuracy}
                                    onChange={(event) =>
                                      setAccuracy(event.target.value)
                                    }
                                  />
                                </label>
                              </section>
                              <section className="gis-capture-step">
                                <h3>3. Save the location</h3>
                                <p>
                                  Save directly to the server when connected.
                                  New locations require separate verification.
                                </p>
                                <div className="toolbar gis-capture-actions">
                                  <button
                                    disabled={
                                      !draftMatchesInput ||
                                      !source.trim() ||
                                      saving ||
                                      Boolean(conflictReview)
                                    }
                                    onClick={() => void saveLocation()}
                                  >
                                    Save unverified location
                                  </button>

                                  <details className="gis-offline-save">
                                    <summary>Save offline instead</summary>
                                    <p>
                                      Keep an encrypted copy on this device for
                                      upload later.
                                    </p>
                                    <label>
                                      Offline app PIN
                                      <input
                                        type="password"
                                        inputMode="numeric"
                                        autoComplete="new-password"
                                        value={queuePin}
                                        onChange={(event) =>
                                          setQueuePin(event.target.value)
                                        }
                                        minLength={8}
                                        maxLength={16}
                                      />
                                    </label>
                                    <button
                                      type="button"
                                      className="secondary"
                                      disabled={
                                        !draftMatchesInput ||
                                        !source.trim() ||
                                        queuePin.length < 8 ||
                                        saving ||
                                        Boolean(conflictReview)
                                      }
                                      onClick={() => void saveForUpload()}
                                    >
                                      Queue encrypted location
                                    </button>
                                  </details>
                                  <button
                                    className="secondary"
                                    disabled={saving}
                                    onClick={cancelLocationEdit}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </section>
                            </div>
                          )}
                          {selected.location?.verification_status ===
                            "unverified" &&
                            !editing && (
                              <button
                                disabled={saving || Boolean(conflictReview)}
                                onClick={() => void verifyLocation()}
                              >
                                Verify current location
                              </button>
                            )}
                        </div>
                      )}
                    <p>
                      House number: {selected.house_number || "Not recorded"}
                    </p>
                    <p>Address: {selected.address_text || "Not recorded"}</p>
                    <p>
                      Recorded purok: {selected.purok_sitio || "Not recorded"}
                    </p>
                    <p>
                      Classification:{" "}
                      {PROPERTY_TYPES[selected.property_type] ?? "Not recorded"}
                    </p>
                    <p>Location: {selected.locationState}</p>
                    <GeographicValidationPanel
                      key={`gv-desktop-${selected.id}-${selected.currentRevisionId ?? "none"}-${refresh}`}
                      locationId={selected.currentRevisionId}
                      enabled={data.configuration.gis_enabled}
                      active={selected.is_active === true}
                      online={online}
                      disabled={editing || saving}
                    />
                    {selected.location && (
                      <p>
                        {selected.location.latitude},{" "}
                        {selected.location.longitude} ·{" "}
                        {selected.location.source} · Accuracy{" "}
                        {selected.location.accuracy_m ?? "not recorded"} m
                      </p>
                    )}
                    {selectedRevision && (
                      <dl className="property-record-metadata">
                        <div>
                          <dt>Collection method</dt>
                          <dd>
                            {selectedRevision.collection_method ||
                              "Not recorded"}
                          </dd>
                        </div>
                        <div>
                          <dt>Recorded date</dt>
                          <dd>{selectedRevision.created_at}</dd>
                        </div>
                        <div>
                          <dt>Staff verification</dt>
                          <dd>{selectedRevision.verification_status}</dd>
                        </div>
                        <div>
                          <dt>Recorded by</dt>
                          <dd>Unavailable from the current API</dd>
                        </div>
                      </dl>
                    )}
                    {!visible.some((p) => p.id === selected.id) && (
                      <p>This selection is hidden by the current filters.</p>
                    )}
                    {saveError && <p role="alert">{saveError}</p>}
                    {saveMessage && <p role="status">{saveMessage}</p>}
                    {conflictReview && (
                      <section
                        className="panel"
                        aria-label="Location conflict review"
                      >
                        <h3>Review changed location</h3>
                        {verificationConflictRevision ? (
                          <p>
                            Attempted verification of revision:{" "}
                            {verificationConflictRevision}
                          </p>
                        ) : (
                          <p>
                            Proposed house point:{" "}
                            {draft
                              ? `${draft.latitude.toFixed(6)}, ${draft.longitude.toFixed(6)}`
                              : "Unavailable"}
                          </p>
                        )}
                        {conflictReview.state === "unavailable" ? (
                          <p>
                            Current database location could not be read. Check
                            permissions and connection before retrying.
                          </p>
                        ) : conflictReview.snapshot.count > 1 ? (
                          <p>
                            Multiple current revisions need administrator
                            review. No revision was selected for retry.
                          </p>
                        ) : conflictReview.snapshot.revision ? (
                          <p>
                            Current database point:{" "}
                            {revisionCoordinates(
                              conflictReview.snapshot.revision,
                            )}{" "}
                            · {conflictReview.snapshot.revision.source} ·{" "}
                            {
                              conflictReview.snapshot.revision
                                .verification_status
                            }
                          </p>
                        ) : (
                          <p>
                            No current database point was returned. Refresh
                            before starting a new correction.
                          </p>
                        )}
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setConflictReview(null);
                            setVerificationConflictRevision(null);
                            setSaveError("");
                            setEditing(false);
                            setDraft(null);
                            setRefresh((value) => value + 1);
                          }}
                        >
                          {verificationConflictRevision
                            ? "Refresh property after conflict"
                            : "Discard draft and refresh property"}
                        </button>
                      </section>
                    )}
                    <PropertyRelations
                      key={selected.id}
                      households={selected.households}
                    />
                    {data.configuration.gis_enabled &&
                      data.locations !== null && (
                        <PropertyLocationHistory
                          key={`${selected.id}-${refresh}`}
                          propertyId={selected.id}
                        />
                      )}
                  </>
                ) : (
                  <p>
                    Choose a marker or a directory entry. Properties without
                    coordinates remain available in the directory.
                  </p>
                )}
                {selectedId && !selected && (
                  <p role="status">
                    The requested property is not present in the authorized
                    directory.
                  </p>
                )}
              </section>
            </div>
          </div>
          <details className="gis-supporting-reports">
            <summary>
              Coverage details, data availability &amp; registry reports
            </summary>{" "}
            <p className="muted">
              Search uses recorded property and household references and labels.
              Household-head search is unavailable from this API.
            </p>
            {boundary && (
              <p>
                {boundaryLabel(boundary.metadata)} ·{" "}
                {boundary.metadata.boundary_version}. Shading is visual context,
                not geofence validation.
              </p>
            )}
            <details className="panel">
              <summary>Additional property and mapping counts</summary>
              <div className="property-metrics">
                {additionalMetrics.map(([label, value]) => (
                  <div key={String(label)}>
                    <span>{label}</span>
                    <strong>{value ?? "Unavailable"}</strong>
                  </div>
                ))}
              </div>
            </details>
            <p className="muted">
              Geographic coverage counts properties with any current recorded
              location divided by all loaded physical properties. Rejected,
              invalid and conflicting records are included in coverage and
              require review; they have no map marker. Verified and unverified
              counts describe usable locations only.
            </p>
            <p>
              Mapping completion:{" "}
              {summary.percent === null ? "Unavailable" : `${summary.percent}%`}
              . Summary covers all loaded database properties; filters affect
              only the map and directory.
            </p>
            {!data.configuration.gis_enabled && (
              <p role="status">
                GIS storage is disabled. Location coverage and verification
                counts are unknown.
              </p>
            )}
            <p className="muted">
              Loaded {loadedAt} (Asia/Manila). Counts describe this loaded view;
              refresh to check for changes.
            </p>
            {data.configuration.gis_enabled && (
              <section
                className="panel"
                aria-label="Database property coverage"
              >
                <h2>Database property coverage</h2>
                {serverSummary ? (
                  <>
                    <p>
                      {serverSummary.mapped} of {serverSummary.total} physical
                      properties mapped (
                      {serverSummary.mapping_percent === null
                        ? "Unavailable"
                        : `${serverSummary.mapping_percent}%`}
                      ); {serverSummary.review} need location review.
                    </p>
                    <p className="muted">
                      Other current states: {serverSummary.unmapped} unmapped,{" "}
                      {serverSummary.verified} verified, {serverSummary.pending}{" "}
                      pending, and {serverSummary.rejected} rejected. Counts
                      share one database query and may differ from the loaded
                      view above if records changed during loading.
                    </p>
                  </>
                ) : serverSummaryError ? (
                  <p role="status">
                    Database coverage is unavailable. Check read permissions or
                    connection; loaded property records remain available above.
                  </p>
                ) : (
                  <p role="status">Loading database coverage…</p>
                )}
              </section>
            )}
            {data.configuration.gis_enabled && (
              <details
                className="panel"
                aria-label="Recorded GIS registry breakdown"
              >
                <summary>Recorded registry breakdown</summary>
                <p className="muted">
                  Counts use each record's stored classification or purok label,
                  including Not recorded. They do not classify boundaries or
                  assign geographic membership. Property counts include all
                  housing units; household and family counts use active records,
                  and resident counts exclude archived profiles.
                </p>
                {registryBreakdown ? (
                  <>
                    <p className="muted">
                      {registryBreakdown.snapshot_consistent
                        ? "These breakdown counts share one database snapshot. Other dashboard sections are loaded separately."
                        : "These breakdown counts were read separately and may reflect changes made during loading."}
                    </p>
                    <CountBreakdown
                      title="Property classifications"
                      rows={registryBreakdown.property_types}
                    />
                    <CountBreakdown
                      title="Properties by recorded purok"
                      rows={registryBreakdown.property_puroks}
                    />
                    <CountBreakdown
                      title="Households by recorded purok"
                      rows={registryBreakdown.household_puroks}
                    />
                    <CountBreakdown
                      title="Families by recorded household purok"
                      rows={registryBreakdown.family_puroks}
                    />
                    <CountBreakdown
                      title="Resident profiles by recorded purok"
                      rows={registryBreakdown.resident_puroks}
                    />
                  </>
                ) : registryBreakdownError ? (
                  <p role="status">
                    Registry breakdown unavailable. Check permissions or
                    connection; no counts were inferred.
                  </p>
                ) : (
                  <p role="status">Loading recorded registry breakdown...</p>
                )}
              </details>
            )}
            {data.locationError && (
              <p role="alert">
                Location revisions could not be read. Coverage is unknown; no
                cached or sample locations are substituted.
              </p>
            )}
            {data.households.some((h) => h.occupancy_conflict) && (
              <p role="status">
                Some households have conflicting housing assignments. Review
                them in the household registry; no property link was inferred.
              </p>
            )}
            <details className="panel">
              <summary>Stored property types · loaded view</summary>
              {Object.keys(summary.types).length ? (
                <dl>
                  {Object.entries(summary.types).map(([label, count]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{count}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p>No property types recorded in this view.</p>
              )}
            </details>
            <details className="panel">
              <summary>Unavailable geographic datasets and metrics</summary>
              <p>
                Official purok boundaries, building footprints, road layers,
                outside/near-boundary counts and geofence-derived statistics are
                unavailable until reviewed data and authoritative spatial
                validation exist. The recorded-purok counts above are labels in
                staff records, not polygon classifications.
              </p>
              <p>
                Official area:{" "}
                {boundary?.metadata.official_area_m2 ?? "Not recorded"} m².
                Calculated area:{" "}
                {boundary?.metadata.calculated_area_m2 ?? "Not recorded"} m².
                Calculated perimeter:{" "}
                {boundary?.metadata.calculated_perimeter_m ?? "Not recorded"} m.
              </p>
            </details>
          </details>
        </>
      )}
    </div>
  );
}
