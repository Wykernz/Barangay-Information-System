import { useId } from "react";

type OfflineLocationPreviewProps = {
  latitude: string;
  longitude: string;
  accuracy: string;
};

function parseCoordinate(value: string, limit: number): number | null {
  if (!value.trim()) return null;

  const parsed = Number(value);

  if (!Number.isFinite(parsed) || Math.abs(parsed) > limit) {
    return null;
  }

  return parsed;
}

function parseAccuracy(value: string): number | null {
  if (!value.trim()) return null;

  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 999999.99) {
    return null;
  }

  return parsed;
}

export default function OfflineLocationPreview({
  latitude,
  longitude,
  accuracy,
}: OfflineLocationPreviewProps) {
  const titleId = useId();
  const descriptionId = useId();

  const lat = parseCoordinate(latitude, 90);
  const lon = parseCoordinate(longitude, 180);
  const accuracyMetres = parseAccuracy(accuracy);

  const validPosition = lat !== null && lon !== null;

  const halfExtent = Math.max(50, (accuracyMetres ?? 0) * 1.25);

  const pixelsPerMetre = 80 / halfExtent;

  const accuracyRadius =
    accuracyMetres === null ? null : accuracyMetres * pixelsPerMetre;

  const scaleMetres = 10 ** Math.floor(Math.log10(halfExtent));

  const scaleWidth = scaleMetres * pixelsPerMetre;

  return (
    <section
      aria-label="Offline location preview"
      style={{
        border: "1px solid #cbd5e1",
        borderRadius: 12,
        padding: 16,
        marginBlock: 16,
        minWidth: 0,
      }}
    >
      <header>
        <h3 style={{ marginTop: 0 }}>House location preview</h3>

        <p>Offline coordinate grid — unverified location.</p>
      </header>

      {!validPosition ? (
        <p role="status">
          Enter valid latitude and longitude to preview the proposed location.
        </p>
      ) : (
        <>
          <svg
            viewBox="0 0 320 240"
            role="img"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            style={{
              display: "block",
              width: "100%",
              maxWidth: 640,
              height: "auto",
              borderRadius: 8,
              background: "#f1f5f9",
            }}
          >
            <title id={titleId}>Proposed house location</title>

            <desc id={descriptionId}>
              Schematic local coordinate grid centered on latitude {lat},
              longitude {lon}.
              {accuracyMetres !== null
                ? ` Reported accuracy radius: ${accuracyMetres} metres.`
                : " Location accuracy is unknown."}
              No geographic basemap is displayed.
            </desc>

            {Array.from({ length: 9 }, (_, index) => {
              const offset = (index - 4) * 20;

              return (
                <g key={index}>
                  <line
                    x1={160 + offset}
                    y1={30}
                    x2={160 + offset}
                    y2={190}
                    stroke="#cbd5e1"
                    strokeWidth={0.8}
                  />

                  <line
                    x1={80}
                    y1={110 + offset}
                    x2={240}
                    y2={110 + offset}
                    stroke="#cbd5e1"
                    strokeWidth={0.8}
                  />
                </g>
              );
            })}

            <line
              x1={80}
              y1={110}
              x2={240}
              y2={110}
              stroke="#94a3b8"
              strokeDasharray="4 4"
            />

            <line
              x1={160}
              y1={30}
              x2={160}
              y2={190}
              stroke="#94a3b8"
              strokeDasharray="4 4"
            />

            {accuracyRadius !== null && (
              <circle
                data-testid="location-accuracy-circle"
                cx={160}
                cy={110}
                r={accuracyRadius}
                fill="#2563eb"
                fillOpacity={0.12}
                stroke="#2563eb"
                strokeWidth={1.5}
                strokeDasharray="5 4"
              />
            )}

            <circle cx={160} cy={110} r={4} fill="#1d4ed8" />

            <path
              d="M160 110
                 C153 99 146 91 146 82
                 A14 14 0 0 1 174 82
                 C174 91 167 99 160 110Z"
              fill="#1d4ed8"
              stroke="#ffffff"
              strokeWidth={1.5}
            />

            <circle cx={160} cy={82} r={4.5} fill="#ffffff" />

            <g stroke="#475569" strokeWidth={1.5}>
              <path
                d="M286 52 V27 L280 36
                   M286 27 L292 36"
                fill="none"
              />
            </g>

            <text
              x={286}
              y={20}
              textAnchor="middle"
              fontSize={11}
              fill="#334155"
            >
              N
            </text>

            <g stroke="#334155" strokeWidth={1.5}>
              <line x1={16} y1={207} x2={16 + scaleWidth} y2={207} />

              <line x1={16} y1={203} x2={16} y2={211} />

              <line
                x1={16 + scaleWidth}
                y1={203}
                x2={16 + scaleWidth}
                y2={211}
              />
            </g>

            <text x={16} y={222} fontSize={10} fill="#334155">
              {scaleMetres >= 1000
                ? `${scaleMetres / 1000} km`
                : `${scaleMetres} m`}
            </text>

            <text x={304} y={222} textAnchor="end" fontSize={10} fill="#475569">
              No geographic basemap
            </text>
          </svg>

          <dl
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
              gap: 12,
              marginBlock: 16,
            }}
          >
            <div>
              <dt>Latitude</dt>
              <dd style={{ margin: 0, fontWeight: 600 }}>{lat.toFixed(6)}</dd>
            </div>

            <div>
              <dt>Longitude</dt>
              <dd style={{ margin: 0, fontWeight: 600 }}>{lon.toFixed(6)}</dd>
            </div>

            <div>
              <dt>Reported accuracy</dt>
              <dd style={{ margin: 0, fontWeight: 600 }}>
                {accuracyMetres === null ? "Unknown" : `±${accuracyMetres} m`}
              </dd>
            </div>

            <div>
              <dt>Verification status</dt>
              <dd style={{ margin: 0, fontWeight: 600 }}>Unverified</dd>
            </div>
          </dl>

          <p>
            Review the coordinates and reported accuracy before queuing this
            location. The preview does not confirm the physical house or
            barangay boundary.
          </p>
        </>
      )}
    </section>
  );
}
