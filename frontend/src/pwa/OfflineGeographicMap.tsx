import { useEffect, useMemo, useState } from "react";

import GeographicMap from "../features/gis/GeographicMap";

import {
  boundaryLabel,
  parseBoundary,
  type Boundary,
} from "../features/gis/boundary";

import type {
  MapConfiguration,
  MapHousehold,
  Position,
} from "../features/gis/api";

type OfflineGeographicMapProps = {
  latitude: string;
  longitude: string;
  accuracy: string;
  disabled?: boolean;
  onPosition: (position: Position) => void;
};

type BoundaryState =
  | { status: "loading" }
  | { status: "ready"; boundary: Boundary }
  | { status: "unavailable" };

const BOUNDARY_URL = "/maps/payahan.geojson";

const EMPTY_HOUSEHOLDS: MapHousehold[] = [];

const OFFLINE_CONFIGURATION: MapConfiguration = {
  center: [12.0715, 124.5922],
  zoom: 16,
  gis_enabled: true,
  can_edit: true,
  boundary_url: BOUNDARY_URL,
  providers: [],
};

function parseCoordinate(value: string, limit: number): number | null {
  if (!value.trim()) {
    return null;
  }

  const parsed = Number(value);

  if (!Number.isFinite(parsed) || Math.abs(parsed) > limit) {
    return null;
  }

  return parsed;
}

function parseAccuracy(value: string): number | null {
  if (!value.trim()) {
    return null;
  }

  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 999999.99) {
    return null;
  }

  return parsed;
}

function validPosition(position: Position): boolean {
  return (
    Number.isFinite(position.latitude) &&
    Number.isFinite(position.longitude) &&
    Math.abs(position.latitude) <= 90 &&
    Math.abs(position.longitude) <= 180
  );
}

export default function OfflineGeographicMap({
  latitude,
  longitude,
  accuracy,
  disabled = false,
  onPosition,
}: OfflineGeographicMapProps) {
  const [boundaryState, setBoundaryState] = useState<BoundaryState>({
    status: "loading",
  });

  const [retryVersion, setRetryVersion] = useState(0);

  const [boundaryFocus, setBoundaryFocus] = useState(1);

  const draft = useMemo<Position | null>(() => {
    const lat = parseCoordinate(latitude, 90);

    const lon = parseCoordinate(longitude, 180);

    if (lat === null || lon === null) {
      return null;
    }

    return {
      latitude: lat,
      longitude: lon,
    };
  }, [latitude, longitude]);

  const accuracyMetres = parseAccuracy(accuracy);

  useEffect(() => {
    const controller = new AbortController();

    let active = true;

    async function loadBoundary() {
      setBoundaryState({
        status: "loading",
      });

      try {
        const response = await fetch(BOUNDARY_URL, {
          method: "GET",
          credentials: "omit",
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error("Offline geographic boundary is unavailable.");
        }

        const data: unknown = await response.json();

        const boundary = parseBoundary(data);

        if (boundary.metadata.boundary_id !== "PH0806003173") {
          throw new Error("Unexpected geographic boundary identifier.");
        }

        if (boundary.metadata.status === "simulated") {
          throw new Error(
            "Simulated boundaries are not accepted for field capture.",
          );
        }

        if (!active || controller.signal.aborted) {
          return;
        }

        setBoundaryState({
          status: "ready",
          boundary,
        });
      } catch {
        if (!active || controller.signal.aborted) {
          return;
        }

        setBoundaryState({
          status: "unavailable",
        });
      }
    }

    void loadBoundary();

    return () => {
      active = false;

      controller.abort();
    };
  }, [retryVersion]);

  function handlePosition(position: Position) {
    if (
      disabled ||
      boundaryState.status !== "ready" ||
      !validPosition(position)
    ) {
      return;
    }

    onPosition(position);
  }

  function focusBoundary() {
    setBoundaryFocus((current) => current + 1);
  }

  return (
    <section
      aria-label="Offline geographic map"
      style={{
        border: "1px solid #cbd5e1",
        borderRadius: 12,
        padding: 16,
        marginBlock: 16,
        minWidth: 0,
      }}
    >
      <header>
        <h3 style={{ marginTop: 0 }}>Geographic location</h3>

        <p>Local boundary map without external map tiles.</p>
      </header>

      {boundaryState.status === "loading" && (
        <p role="status">Loading local geographic boundary...</p>
      )}

      {boundaryState.status === "unavailable" && (
        <div>
          <p role="status">
            Local geographic boundary is unavailable. Continue using the
            coordinate preview or retry when the application data is available.
          </p>

          <button
            type="button"
            disabled={disabled}
            onClick={() => setRetryVersion((current) => current + 1)}
          >
            Retry local map
          </button>
        </div>
      )}

      {boundaryState.status === "ready" && (
        <>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 12,
              marginBottom: 12,
            }}
          >
            <strong>{boundaryLabel(boundaryState.boundary.metadata)}</strong>

            <button type="button" onClick={focusBoundary}>
              View barangay boundary
            </button>
          </div>

          <div
            style={{
              minHeight: 320,
              height: 360,
              position: "relative",
              overflow: "hidden",
              border: "1px solid #cbd5e1",
              borderRadius: 8,
              background: "#eef2f6",
            }}
          >
            <GeographicMap
              configuration={OFFLINE_CONFIGURATION}
              provider={undefined}
              households={EMPTY_HOUSEHOLDS}
              selected={undefined}
              draft={draft}
              draftAccuracyM={accuracyMetres}
              editing={!disabled}
              boundary={boundaryState.boundary}
              boundaryFocus={boundaryFocus}
              onSelect={() => {}}
              onPosition={handlePosition}
              onTileError={() => {}}
              mapLabel="Offline Payahan boundary map"
            />
          </div>

          <p>
            {disabled
              ? "Location editing is temporarily disabled."
              : "Tap the map or drag the proposed marker to select a location."}
          </p>

          <dl
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
              gap: 12,
            }}
          >
            <div>
              <dt>Latitude</dt>

              <dd style={{ margin: 0 }}>
                {draft ? draft.latitude.toFixed(6) : "Not selected"}
              </dd>
            </div>

            <div>
              <dt>Longitude</dt>

              <dd style={{ margin: 0 }}>
                {draft ? draft.longitude.toFixed(6) : "Not selected"}
              </dd>
            </div>

            <div>
              <dt>Reported accuracy</dt>

              <dd style={{ margin: 0 }}>
                {accuracyMetres === null ? "Unknown" : `±${accuracyMetres} m`}
              </dd>
            </div>

            <div>
              <dt>Location verification</dt>

              <dd style={{ margin: 0 }}>Unverified</dd>
            </div>
          </dl>

          <div
            style={{
              borderTop: "1px solid #cbd5e1",
              paddingTop: 12,
              marginTop: 16,
              fontSize: 13,
              overflowWrap: "anywhere",
            }}
          >
            <p>
              <strong>Geographic source:</strong>{" "}
              {boundaryState.boundary.metadata.source_agency}
            </p>

            <p>
              <strong>Dataset version:</strong>{" "}
              {boundaryState.boundary.metadata.boundary_version}
            </p>

            <p>
              <strong>Licence:</strong>{" "}
              {boundaryState.boundary.metadata.licence}
            </p>

            <p>
              This boundary provides geographic context. It does not establish
              official boundary membership, property ownership or physical house
              verification.
            </p>

            <p>
              Roads, buildings and satellite imagery are not included in this
              local boundary map.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
