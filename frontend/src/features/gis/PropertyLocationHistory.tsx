import { useEffect, useState } from "react";
import { readPages, type LocationRevision } from "./properties";

export default function PropertyLocationHistory({
  propertyId,
}: {
  propertyId: string;
}) {
  const [revisions, setRevisions] = useState<LocationRevision[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setRevisions(null);
    setFailed(false);
    void readPages<LocationRevision>("housing-locations/", controller.signal, {
      housing_unit: propertyId,
    })
      .then((rows) => {
        if (controller.signal.aborted) return;
        setRevisions(
          [
            ...new Map(
              rows
                .filter((row) => row.housing_unit === propertyId)
                .map((row) => [row.id, row]),
            ).values(),
          ].sort(
            (a, b) =>
              b.created_at.localeCompare(a.created_at) ||
              b.id.localeCompare(a.id),
          ),
        );
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [propertyId]);
  return (
    <section
      aria-label="Property location history"
      className="property-location-history"
    >
      <h3>Location revision history</h3>
      {failed ? (
        <p role="status">
          Location history unavailable. Check read permissions or connection.
        </p>
      ) : revisions === null ? (
        <p role="status">Loading location history…</p>
      ) : revisions.length === 0 ? (
        <p>No location revision is recorded for this property.</p>
      ) : (
        <ol>
          {revisions.map((revision) => {
            const point = revision.geometry?.coordinates;
            const validPoint =
              revision.geometry?.type === "Point" &&
              Array.isArray(point) &&
              point.length === 2 &&
              point.every(Number.isFinite) &&
              Math.abs(point[0]) <= 180 &&
              Math.abs(point[1]) <= 90;
            return (
              <li key={revision.id}>
                <strong>
                  {revision.superseded_by === null
                    ? "Current revision"
                    : "Superseded revision"}
                </strong>
                <p>
                  Recorded {revision.created_at} ·{" "}
                  {revision.verification_status} · Source: {revision.source}
                </p>
                <p>
                  {validPoint
                    ? `${point[1]}, ${point[0]}`
                    : "Point geometry unavailable or invalid"}
                  {" · "}Accuracy: {revision.accuracy_m ?? "not recorded"} m ·
                  Method: {revision.collection_method || "not recorded"} · CRS:{" "}
                  {revision.source_crs || "not recorded"}
                </p>
                {revision.verified_at && <p>Verified {revision.verified_at}</p>}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
