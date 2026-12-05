import L from "leaflet";
import type { Boundary } from "./boundary";
import type { MapProperty } from "./properties";

export function clusterProperties(
  rows: MapProperty[],
  project: (row: MapProperty) => { x: number; y: number },
  enabled: boolean,
  selectedId: string | null,
) {
  const groups = new Map<string, MapProperty[]>();
  for (const row of rows) {
    if (!row.location) continue;
    const point = project(row);
    const key =
      !enabled || row.id === selectedId
        ? row.id
        : `${Math.floor(point.x / 60)}:${Math.floor(point.y / 60)}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()];
}
export function outsideMask(boundary: Boundary) {
  const rings = boundary.features.flatMap((feature) =>
    feature.geometry.type === "Polygon"
      ? feature.geometry.coordinates
      : feature.geometry.coordinates.flat(),
  );
  return {
    type: "Feature" as const,
    properties: {},
    geometry: {
      type: "Polygon" as const,
      coordinates: [
        [
          [-180, -85],
          [180, -85],
          [180, 85],
          [-180, 85],
          [-180, -85],
        ],
        ...rings,
      ],
    },
  };
}
export function renderPropertyLayer(
  map: L.Map,
  options: {
    rows: MapProperty[];
    selectedId: string | null;
    clustering: boolean;
    onSelect: (id: string) => void;
    onCluster: (ids: string[]) => void;
  },
) {
  const layer = L.layerGroup().addTo(map);
  const draw = () => {
    layer.clearLayers();
    for (const group of clusterProperties(
      options.rows,
      (row) =>
        map.project(
          [row.location!.latitude, row.location!.longitude],
          map.getZoom(),
        ),
      options.clustering && map.getZoom() < 18,
      options.selectedId,
    )) {
      const row = group[0];
      const cluster = group.length > 1;
      const point: L.LatLngExpression = cluster
        ? [
            group.reduce((sum, r) => sum + r.location!.latitude, 0) /
              group.length,
            group.reduce((sum, r) => sum + r.location!.longitude, 0) /
              group.length,
          ]
        : [row.location!.latitude, row.location!.longitude];
      const marker = L.marker(point, {
        zIndexOffset: row.id === options.selectedId ? 1000 : cluster ? 100 : 0,
        icon: L.divIcon({
          className: "property-marker",
          html: `<span class="property-marker-dot ${cluster ? "property-cluster" : row.id === options.selectedId ? "is-selected" : row.location!.verification_status === "verified" ? "is-verified" : "is-pending"}">${cluster ? group.length : "⌂"}</span>`,
          iconSize: [44, 44],
          iconAnchor: [22, 22],
        }),
        title: cluster
          ? `${group.length} physical properties; zoom to expand`
          : `${row.reference}: ${row.label}`,
      }).addTo(layer);
      const text = document.createElement("span");
      text.textContent = cluster
        ? `${group.length} properties`
        : `${row.house_number || "Not numbered"} · ${row.reference}`;
      marker.bindTooltip(text);
      marker.on("click", () => {
        if (!cluster) options.onSelect(row.id);
        else {
          options.onCluster(group.map((r) => r.id));
          map.fitBounds(
            L.latLngBounds(
              group.map(
                (r) =>
                  [r.location!.latitude, r.location!.longitude] as [
                    number,
                    number,
                  ],
              ),
            ),
            { padding: [35, 35], maxZoom: Math.min(map.getZoom() + 2, 18) },
          );
        }
      });
    }
  };
  draw();
  map.on("zoomend moveend", draw);
  return () => {
    map.off("zoomend moveend", draw);
    layer.remove();
  };
}
