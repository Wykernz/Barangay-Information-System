import { Component, lazy, Suspense, useState, type ReactNode } from "react";

import OfflineLocationPreview from "./OfflineLocationPreview";

import type { Position } from "../features/gis/api";

import "./offline-geographic-map.css";

const OfflineGeographicMap = lazy(() => import("./OfflineGeographicMap"));

type OfflineCaptureMapProps = {
  latitude: string;
  longitude: string;
  accuracy: string;
  disabled: boolean;
  sessionIsCurrent: () => boolean;
  onPosition: (position: Position) => void;
};

type MapErrorBoundaryProps = {
  children: ReactNode;
};

type MapErrorBoundaryState = {
  failed: boolean;
};

class MapErrorBoundary extends Component<
  MapErrorBoundaryProps,
  MapErrorBoundaryState
> {
  state: MapErrorBoundaryState = {
    failed: false,
  };

  static getDerivedStateFromError(): MapErrorBoundaryState {
    return {
      failed: true,
    };
  }

  render() {
    if (this.state.failed) {
      return (
        <section aria-label="Geographic map unavailable">
          <p role="status">
            The geographic map could not be opened. Continue using the
            coordinate preview.
          </p>

          <p>
            Reconnect to the barangay server and reopen the application to
            restore unavailable application resources.
          </p>
        </section>
      );
    }

    return this.props.children;
  }
}

function isValidPosition(position: Position): boolean {
  return (
    Number.isFinite(position.latitude) &&
    Number.isFinite(position.longitude) &&
    Math.abs(position.latitude) <= 90 &&
    Math.abs(position.longitude) <= 180
  );
}

export default function OfflineCaptureMap({
  latitude,
  longitude,
  accuracy,
  disabled,
  sessionIsCurrent,
  onPosition,
}: OfflineCaptureMapProps) {
  const [showGeographicMap, setShowGeographicMap] = useState(false);

  function selectPosition(position: Position) {
    if (disabled || !sessionIsCurrent() || !isValidPosition(position)) {
      return;
    }

    onPosition(position);
  }

  function toggleGeographicMap() {
    if (disabled || !sessionIsCurrent()) {
      return;
    }

    setShowGeographicMap((current) => !current);
  }

  return (
    <section aria-label="Offline location review">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 12,
          marginBlock: 16,
        }}
      >
        <div>
          <h3 style={{ margin: 0 }}>Review house location</h3>

          <p style={{ marginBlock: 4 }}>
            Review the coordinates or open the local geographic map.
          </p>
        </div>

        <button
          type="button"
          disabled={disabled}
          aria-expanded={showGeographicMap}
          onClick={toggleGeographicMap}
        >
          {showGeographicMap ? "Close geographic map" : "Open geographic map"}
        </button>
      </div>

      {showGeographicMap && (
        <MapErrorBoundary>
          <Suspense
            fallback={
              <section aria-label="Loading geographic map">
                <p role="status">Opening local geographic map...</p>

                <p>
                  The coordinate preview remains available while the map loads.
                </p>
              </section>
            }
          >
            <OfflineGeographicMap
              latitude={latitude}
              longitude={longitude}
              accuracy={accuracy}
              disabled={disabled}
              onPosition={selectPosition}
            />
          </Suspense>
        </MapErrorBoundary>
      )}

      <details open={!showGeographicMap}>
        <summary>Coordinate grid fallback</summary>
        <OfflineLocationPreview
          latitude={latitude}
          longitude={longitude}
          accuracy={accuracy}
        />
      </details>
    </section>
  );
}
