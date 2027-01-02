"""Pure-Python pre-import validator for GIS boundary GeoJSON and hazard manifests.

Runs on Windows and Linux without GDAL. Validates structure, provenance, WGS84
ring closure, and hazard legend integrity without inventing official data.
"""

import argparse
import hashlib
import json
import math
import re
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

MAX_FILE_BYTES = 10 * 1024 * 1024
HAZARD_URL_PATTERN = re.compile(r"^/maps/hazards/[a-zA-Z0-9_-]+\.geojson$")
HEX_COLOR_PATTERN = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")


class GisValidationError(ValueError):
    """Raised when a boundary GeoJSON or hazard manifest fails pre-import checks."""


def _sha256_bytes(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def _load_json_bounded(path: Path) -> tuple[object, str]:
    try:
        with path.open("rb") as stream:
            raw = stream.read(MAX_FILE_BYTES + 1)
    except OSError as exc:
        raise GisValidationError(f"Cannot read file: {path}") from exc
    if len(raw) > MAX_FILE_BYTES:
        raise GisValidationError(f"File exceeds 10 MiB limit: {path}")
    try:
        document = json.loads(raw.decode("utf-8-sig"))
    except (UnicodeError, ValueError) as exc:
        raise GisValidationError(f"Invalid UTF-8 JSON: {path}") from exc
    return document, _sha256_bytes(raw)


def _is_non_empty_str(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _is_https_url(value: object) -> bool:
    if not _is_non_empty_str(value):
        return False
    parsed = urlsplit(str(value).strip())
    return parsed.scheme == "https" and bool(parsed.netloc)


def _is_iso_date(value: object) -> bool:
    if not _is_non_empty_str(value):
        return False
    text = str(value).strip()
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", text):
        return False
    try:
        date.fromisoformat(text)
    except ValueError:
        return False
    return True


def _validate_position(position: object, context: str) -> tuple[float, float]:
    if not isinstance(position, list) or len(position) < 2:
        raise GisValidationError(f"{context}: coordinate position must have [lon, lat].")
    lon, lat = position[0], position[1]
    if (
        isinstance(lon, bool)
        or isinstance(lat, bool)
        or not isinstance(lon, (int, float))
        or not isinstance(lat, (int, float))
    ):
        raise GisValidationError(f"{context}: coordinates must be finite numbers.")
    if not (math.isfinite(lon) and math.isfinite(lat)):
        raise GisValidationError(f"{context}: coordinates must be finite numbers.")
    if not (-180.0 <= lon <= 180.0 and -90.0 <= lat <= 90.0):
        raise GisValidationError(f"{context}: coordinate outside WGS84 bounds.")
    return float(lon), float(lat)


def _validate_ring(ring: object, context: str) -> None:
    if not isinstance(ring, list) or len(ring) < 4:
        raise GisValidationError(f"{context}: polygon ring must have at least 4 positions.")
    first = _validate_position(ring[0], f"{context}[0]")
    for idx, pos in enumerate(ring[1:], start=1):
        current = _validate_position(pos, f"{context}[{idx}]")
    if first != current:
        raise GisValidationError(f"{context}: polygon ring is not closed.")


def _validate_polygon_geometry(geometry: object, context: str) -> str:
    if not isinstance(geometry, dict):
        raise GisValidationError(f"{context}: geometry must be an object.")
    if "crs" in geometry:
        raise GisValidationError(f"{context}: nested CRS declarations are unsupported.")
    geom_type = geometry.get("type")
    coords = geometry.get("coordinates")
    if geom_type == "Polygon":
        if not isinstance(coords, list) or not coords:
            raise GisValidationError(f"{context}: Polygon coordinates must be a non-empty list.")
        for ring_idx, ring in enumerate(coords):
            _validate_ring(ring, f"{context}.rings[{ring_idx}]")
        return "Polygon"
    if geom_type == "MultiPolygon":
        if not isinstance(coords, list) or not coords:
            raise GisValidationError(
                f"{context}: MultiPolygon coordinates must be a non-empty list."
            )
        for poly_idx, polygon in enumerate(coords):
            if not isinstance(polygon, list) or not polygon:
                raise GisValidationError(
                    f"{context}.polygons[{poly_idx}]: polygon must be non-empty."
                )
            for ring_idx, ring in enumerate(polygon):
                _validate_ring(ring, f"{context}.polygons[{poly_idx}].rings[{ring_idx}]")
        return "MultiPolygon"
    raise GisValidationError(f"{context}: only Polygon and MultiPolygon are supported.")


def validate_boundary_geojson(path: Path) -> dict:
    document, digest = _load_json_bounded(path)
    if not isinstance(document, dict):
        raise GisValidationError("Boundary GeoJSON must be a JSON object.")
    if document.get("type") != "FeatureCollection":
        raise GisValidationError("Boundary GeoJSON must be a FeatureCollection.")
    if "crs" in document:
        raise GisValidationError("Legacy GeoJSON CRS declarations are unsupported.")

    metadata = document.get("metadata")
    if not isinstance(metadata, dict):
        raise GisValidationError("Boundary metadata object is required.")
    if metadata.get("crs") != "EPSG:4326":
        raise GisValidationError("Boundary metadata crs must be EPSG:4326.")
    for key in ("name", "source_agency", "status"):
        if not _is_non_empty_str(metadata.get(key)):
            raise GisValidationError(f"Boundary metadata '{key}' is required.")
    if not _is_https_url(metadata.get("source_url")):
        raise GisValidationError("Boundary metadata 'source_url' must be an HTTPS URL.")
    if not _is_https_url(metadata.get("licence_url")):
        raise GisValidationError("Boundary metadata 'licence_url' must be an HTTPS URL.")
    if not _is_iso_date(metadata.get("source_date")):
        raise GisValidationError("Boundary metadata 'source_date' must be YYYY-MM-DD.")

    features = document.get("features")
    if not isinstance(features, list) or len(features) != 1:
        raise GisValidationError("Boundary GeoJSON must contain exactly one feature.")
    feature = features[0]
    if not isinstance(feature, dict) or feature.get("type") != "Feature":
        raise GisValidationError("Boundary feature must be a GeoJSON Feature object.")
    if "crs" in feature:
        raise GisValidationError("Nested feature CRS declarations are unsupported.")

    geom_type = _validate_polygon_geometry(feature.get("geometry"), "boundary.geometry")
    return {
        "name": metadata["name"].strip(),
        "geometry_type": geom_type,
        "status": metadata["status"].strip(),
        "sha256": digest,
        "is_official_approval": False,
    }


def validate_hazard_manifest(manifest_path: Path, maps_root: Path | None = None) -> dict:
    document, digest = _load_json_bounded(manifest_path)
    if not isinstance(document, dict):
        raise GisValidationError("Hazard manifest must be a JSON object.")
    if document.get("version") != 1 or not isinstance(document.get("layers"), list):
        raise GisValidationError("Hazard manifest requires version 1 and a layers list.")

    seen_ids: set[str] = set()
    validated_layers = 0
    for index, layer in enumerate(document["layers"]):
        ctx = f"layers[{index}]"
        if not isinstance(layer, dict):
            raise GisValidationError(f"{ctx}: layer entry must be an object.")
        layer_id = layer.get("id")
        if not _is_non_empty_str(layer_id) or layer_id in seen_ids:
            raise GisValidationError(f"{ctx}: layer id must be non-empty and unique.")
        seen_ids.add(layer_id)

        if layer.get("kind") not in ("flood", "fire"):
            raise GisValidationError(f"{ctx}: kind must be 'flood' or 'fire'.")
        if not _is_non_empty_str(layer.get("label")):
            raise GisValidationError(f"{ctx}: label is required.")
        url = layer.get("url")
        if not isinstance(url, str) or not HAZARD_URL_PATTERN.match(url):
            raise GisValidationError(f"{ctx}: url must match /maps/hazards/<name>.geojson.")
        if not _is_non_empty_str(layer.get("source")):
            raise GisValidationError(f"{ctx}: source is required.")
        if not _is_https_url(layer.get("source_url")):
            raise GisValidationError(f"{ctx}: source_url must be an HTTPS URL.")
        if not _is_https_url(layer.get("licence_url")):
            raise GisValidationError(f"{ctx}: licence_url must be an HTTPS URL.")
        if not _is_iso_date(layer.get("source_date")):
            raise GisValidationError(f"{ctx}: source_date must be YYYY-MM-DD.")
        status = layer.get("status")
        if status not in ("indicative", "locally_reviewed"):
            raise GisValidationError(f"{ctx}: status must be 'indicative' or 'locally_reviewed'.")
        if status == "locally_reviewed" and not _is_non_empty_str(layer.get("review_authority")):
            raise GisValidationError(f"{ctx}: review_authority is required for locally_reviewed.")

        legend = layer.get("legend")
        if not isinstance(legend, list) or not legend:
            raise GisValidationError(f"{ctx}: legend must be a non-empty list.")
        classes: set[str] = set()
        for item_idx, item in enumerate(legend):
            if not isinstance(item, dict):
                raise GisValidationError(f"{ctx}.legend[{item_idx}]: entry must be an object.")
            val = item.get("value")
            if not _is_non_empty_str(val) or val in classes:
                raise GisValidationError(
                    f"{ctx}.legend[{item_idx}]: value must be non-empty and unique."
                )
            classes.add(val)
            if not _is_non_empty_str(item.get("label")):
                raise GisValidationError(f"{ctx}.legend[{item_idx}]: label is required.")
            color = item.get("color")
            if not isinstance(color, str) or not HEX_COLOR_PATTERN.match(color):
                raise GisValidationError(
                    f"{ctx}.legend[{item_idx}]: color must be hex (#RGB/#RRGGBB)."
                )

        if maps_root is not None:
            layer_path = (maps_root / url.lstrip("/")).resolve()
            if not layer_path.is_relative_to(maps_root.resolve()):
                raise GisValidationError(f"{ctx}: layer path escapes maps root.")
            if not layer_path.is_file():
                raise GisValidationError(f"{ctx}: referenced GeoJSON file missing: {url}")
            layer_doc, _ = _load_json_bounded(layer_path)
            if not isinstance(layer_doc, dict) or layer_doc.get("type") != "FeatureCollection":
                raise GisValidationError(f"{ctx}: layer file must be a FeatureCollection.")
            features = layer_doc.get("features")
            if not isinstance(features, list):
                raise GisValidationError(f"{ctx}: layer file features must be a list.")
            for feat_idx, feat in enumerate(features):
                fctx = f"{ctx}.features[{feat_idx}]"
                if not isinstance(feat, dict) or feat.get("type") != "Feature":
                    raise GisValidationError(f"{fctx}: must be a GeoJSON Feature.")
                _validate_polygon_geometry(feat.get("geometry"), f"{fctx}.geometry")
                props = feat.get("properties")
                if not isinstance(props, dict) or props.get("risk_class") not in classes:
                    raise GisValidationError(
                        f"{fctx}: properties.risk_class must match a legend value."
                    )
        validated_layers += 1

    return {"layer_count": validated_layers, "sha256": digest}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Validate GIS boundary GeoJSON and hazard layer manifests before import."
    )
    parser.add_argument("--boundary", type=Path, help="Path to boundary FeatureCollection GeoJSON.")
    parser.add_argument("--hazards-manifest", type=Path, help="Path to hazards/manifest.json file.")
    parser.add_argument(
        "--maps-root",
        type=Path,
        help="Public root containing /maps/hazards/*.geojson (e.g. frontend/public).",
    )
    args = parser.parse_args(argv)
    if not args.boundary and not args.hazards_manifest:
        parser.error("Provide --boundary and/or --hazards-manifest.")

    try:
        if args.boundary:
            result = validate_boundary_geojson(args.boundary)
            print(
                f"PASS boundary: {result['name']} ({result['geometry_type']}, "
                f"status={result['status']}, sha256={result['sha256'][:16]}...)"
            )
            print("NOTE: Static validation is not official boundary approval.")
        if args.hazards_manifest:
            result = validate_hazard_manifest(args.hazards_manifest, args.maps_root)
            print(
                f"PASS hazards manifest: {result['layer_count']} layer(s) "
                f"(sha256={result['sha256'][:16]}...)"
            )
        return 0
    except GisValidationError as exc:
        print(f"FAIL: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
