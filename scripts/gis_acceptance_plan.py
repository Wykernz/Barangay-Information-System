"""Render approval-gated native GIS stages. This module never runs native commands."""

import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def acceptance_plan(workspace: Path, target: Path) -> dict:
    """Build an inert plan confined to ignored .local; do not create directories."""
    local = (workspace.resolve() / ".local").resolve()
    target = target.resolve()
    if target == local or not target.is_relative_to(local):
        raise ValueError("Acceptance artifacts must be in a child of workspace .local")
    steps = [
        (
            "provenance",
            "Review origin, hashes/signatures and dependency closure; preserve security markings.",
        ),
        (
            "gdal",
            "Import GDAL using approved process-local paths; record GDAL_VERSION.",
        ),
        (
            "geos",
            "Create GEOS Point(1,1,srid=4326); record geos_version; assert validity.",
        ),
        (
            "proj",
            "Transform synthetic (1,1) EPSG:4326 to 3857 and back; verify axes and result near "
            "(111319.490793,111325.142866).",
        ),
        (
            "postgres",
            "Initialize fresh loopback SCRAM cluster, random secret/unused port; "
            "verify run marker and data_directory.",
        ),
        (
            "extension",
            "Inspect pg_available_extensions; create postgis only in new DB after approval.",
        ),
        (
            "versions",
            "SELECT PostGIS_Full_Version(); compare server/client libraries to manifest.",
        ),
        (
            "django",
            "Initialize GeoDjango with explicit synthetic environment; do not load backend/.env.",
        ),
        (
            "state",
            "Compare MigrationLoader(None) state with apps via MigrationAutodetector.",
        ),
        (
            "sql",
            "Collect sqlmigrate gis 0002 output; inspect before migration approval.",
        ),
        (
            "forward",
            "After SQL approval, migrate new DB as migration owner; capture schema/triggers.",
        ),
        (
            "triggers",
            "Run integrity tests: actor spoofing/search_path, scope, audit identity, "
            "precision and two-connection races.",
        ),
        (
            "reverse",
            "Reverse empty schema; prove populated history blocks reverse. "
            "Retain evidence; never bypass guards for cleanup.",
        ),
        (
            "restricted-role",
            "Connect as restricted nonowner; deny DDL/TRUNCATE/audit mutation, "
            "no superuser/CREATEDB/CREATEROLE/replication.",
        ),
        (
            "regression",
            "Run GIS suite on disposable DBs; report skips and stop on failures. "
            "Stop cluster; retain private artifacts.",
        ),
    ]
    return {
        "status": "PLAN_ONLY_NOT_EXECUTED",
        "root": str(target),
        "artifacts": [
            "provenance.json",
            "package-lock.json",
            "versions.json",
            "migration-0002.sql",
            "test-results.txt",
        ],
        "rules": [
            "No existing database",
            "No production geometry",
            "No machine-wide changes",
            "Each native execution requires explicit user approval; this plan grants none",
        ],
        "stages": [
            {
                "id": key,
                "depends_on": [] if index == 0 else [steps[index - 1][0]],
                "approval_required": True,
                "operation": operation,
            }
            for index, (key, operation) in enumerate(steps)
        ],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--root", type=Path, default=ROOT / ".local/gis-native/review-pending"
    )
    args = parser.parse_args()
    print(json.dumps(acceptance_plan(ROOT, args.root), indent=2))


if __name__ == "__main__":
    main()
