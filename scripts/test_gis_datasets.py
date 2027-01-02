"""Tests for the pure-Python GIS boundary & hazard pre-import validator."""

import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

from check_gis_datasets import (  # noqa: E402
    GisValidationError,
    validate_boundary_geojson,
    validate_hazard_manifest,
)


def _valid_boundary():
    return {
        "type": "FeatureCollection",
        "metadata": {
            "crs": "EPSG:4326",
            "name": "Synthetic Barangay Boundary",
            "source_agency": "Synthetic Mapping Agency",
            "source_url": "https://example.invalid/boundary",
            "source_date": "2026-12-01",
            "licence_url": "https://example.invalid/licence",
            "status": "indicative",
        },
        "features": [
            {
                "type": "Feature",
                "properties": {},
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [
                        [
                            [124.5, 12.0],
                            [124.6, 12.0],
                            [124.6, 12.1],
                            [124.5, 12.1],
                            [124.5, 12.0],
                        ]
                    ],
                },
            }
        ],
    }


def _write_json(path: Path, payload: object) -> Path:
    path.write_text(json.dumps(payload), encoding="utf-8")
    return path


def test_valid_synthetic_boundary_passes(tmp_path):
    result = validate_boundary_geojson(_write_json(tmp_path / "b.geojson", _valid_boundary()))
    assert result["geometry_type"] == "Polygon"
    assert result["status"] == "indicative"
    assert result["is_official_approval"] is False
    assert len(result["sha256"]) == 64


@pytest.mark.parametrize(
    "mutator, match",
    [
        (lambda d: d.update({"crs": {"type": "name"}}), "Legacy GeoJSON CRS"),
        (lambda d: d["features"][0].update({"crs": {}}), "Nested feature CRS"),
        (lambda d: d["metadata"].update({"crs": "EPSG:3857"}), "EPSG:4326"),
        (lambda d: d["metadata"].update({"source_url": "http://example.invalid"}), "HTTPS"),
        (lambda d: d["metadata"].update({"licence_url": "ftp://example.invalid"}), "HTTPS"),
        (lambda d: d["features"].append(d["features"][0]), "exactly one feature"),
        (
            lambda d: d["features"][0]["geometry"]["coordinates"][0].pop(),
            "not closed",
        ),
        (
            lambda d: d["features"][0]["geometry"]["coordinates"][0][1].__setitem__(0, 200.0),
            "WGS84",
        ),
        (
            lambda d: d["features"][0].update(
                {"geometry": {"type": "Point", "coordinates": [124.5, 12.0]}}
            ),
            "Polygon and MultiPolygon",
        ),
    ],
)
def test_invalid_boundaries_are_rejected(tmp_path, mutator, match):
    doc = _valid_boundary()
    mutator(doc)
    with pytest.raises(GisValidationError, match=match):
        validate_boundary_geojson(_write_json(tmp_path / "bad.geojson", doc))


def test_repository_boundary_and_hazard_manifest_pass():
    boundary_path = ROOT / "frontend" / "public" / "maps" / "payahan.geojson"
    manifest_path = ROOT / "frontend" / "public" / "maps" / "hazards" / "manifest.json"
    public_root = ROOT / "frontend" / "public"

    boundary = validate_boundary_geojson(boundary_path)
    assert boundary["status"] == "indicative"
    assert boundary["is_official_approval"] is False

    manifest = validate_hazard_manifest(manifest_path, public_root)
    assert manifest["layer_count"] == 0


def test_populated_hazard_manifest_validates_files_and_legend(tmp_path):
    hazards_dir = tmp_path / "maps" / "hazards"
    hazards_dir.mkdir(parents=True)
    _write_json(
        hazards_dir / "flood_zone.geojson",
        {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "properties": {"risk_class": "high"},
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [
                            [
                                [124.5, 12.0],
                                [124.6, 12.0],
                                [124.6, 12.1],
                                [124.5, 12.1],
                                [124.5, 12.0],
                            ]
                        ],
                    },
                }
            ],
        },
    )
    manifest = {
        "version": 1,
        "layers": [
            {
                "id": "flood-1",
                "kind": "flood",
                "label": "Synthetic Flood Overlay",
                "url": "/maps/hazards/flood_zone.geojson",
                "source": "Synthetic Agency",
                "source_url": "https://example.invalid/hazards",
                "source_date": "2026-12-01",
                "licence_url": "https://example.invalid/licence",
                "status": "locally_reviewed",
                "review_authority": "Synthetic GIS Reviewer",
                "legend": [{"value": "high", "label": "High", "color": "#cc3300"}],
            }
        ],
    }
    manifest_path = _write_json(hazards_dir / "manifest.json", manifest)
    assert validate_hazard_manifest(manifest_path, tmp_path)["layer_count"] == 1

    # Missing review_authority rejected for locally_reviewed.
    del manifest["layers"][0]["review_authority"]
    _write_json(manifest_path, manifest)
    with pytest.raises(GisValidationError, match="review_authority"):
        validate_hazard_manifest(manifest_path, tmp_path)

    # Mismatched risk_class rejected.
    manifest["layers"][0]["review_authority"] = "Synthetic GIS Reviewer"
    manifest["layers"][0]["legend"] = [{"value": "low", "label": "Low", "color": "#00aa00"}]
    _write_json(manifest_path, manifest)
    with pytest.raises(GisValidationError, match="risk_class"):
        validate_hazard_manifest(manifest_path, tmp_path)
