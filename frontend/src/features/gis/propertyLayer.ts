import L from "leaflet";
import type { Boundary } from "./boundary";
import type { MapProperty } from "./properties";

/* GIS-03B overlap grouping */
export function clusterProperties(
  rows: MapProperty[],
  project: (row: MapProperty) => { x: number; y: number },
  enabled: boolean,
  selectedId: string | null,
) {
  const mapped = rows.filter((row) => row.location);

  if (!enabled) {
    return mapped.map((row) => [row]);
  }

  const distance = 48;
  const points = mapped.map(project);
  const parents = mapped.map((_, index) => index);
  const cells = new Map<string, number[]>();

  function root(index: number): number {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  }

  function merge(a: number, b: number) {
    const first = root(a);
    const second = root(b);

    if (first !== second) {
      parents[second] = first;
    }
  }

  points.forEach((point, index) => {
    const x = Math.floor(point.x / distance);
    const y = Math.floor(point.y / distance);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const nearby = cells.get(`${x + dx}:${y + dy}`) ?? [];

        for (const other of nearby) {
          const candidate = points[other];

          if (
            Math.hypot(point.x - candidate.x, point.y - candidate.y) < distance
          ) {
            merge(index, other);
          }
        }
      }
    }

    const key = `${x}:${y}`;
    const existing = cells.get(key) ?? [];
    existing.push(index);
    cells.set(key, existing);
  });

  const groups = new Map<number, MapProperty[]>();

  mapped.forEach((row, index) => {
    const key = root(index);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  });

  return [...groups.values()].map((group) => {
    const selectedIndex = group.findIndex((row) => row.id === selectedId);

    if (selectedIndex > 0) {
      const [selected] = group.splice(selectedIndex, 1);
      group.unshift(selected);
    }

    return group;
  });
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
      options.clustering,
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
          html: `<span class="property-marker-dot ${cluster ? (row.id === options.selectedId ? "property-cluster is-selected" : "property-cluster") : row.id === options.selectedId ? "is-selected" : row.location!.verification_status === "verified" ? "is-verified" : "is-pending"}">${cluster ? group.length : "⌂"}</span>`,
          iconSize: [44, 44],
          iconAnchor: [22, 22],
        }),
        title: cluster
          ? `${group.length} nearby properties; select to inspect`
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
