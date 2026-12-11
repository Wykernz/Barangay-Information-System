"""Regression tests for the boundary import command."""

import json
from io import StringIO
from unittest.mock import patch

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError

from gis.management.commands.import_boundary import (
    Command,
    load_boundary,
)


@pytest.fixture
def boundary_document():
    return {
        "type": "FeatureCollection",
        "metadata": {
            "name": "Synthetic test boundary",
            "crs": "EPSG:4326",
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
                            [124.57, 12.08],
                            [124.58, 12.08],
                            [124.58, 12.09],
                            [124.57, 12.09],
                            [124.57, 12.08],
                        ]
                    ],
                },
            }
        ],
    }


@pytest.fixture
def write_boundary(tmp_path):
    def write(document):
        path = tmp_path / "boundary.geojson"
        path.write_text(
            json.dumps(document),
            encoding="utf-8",
        )
        return path

    return write


def test_valid_polygon(boundary_document, write_boundary):
    geometry, metadata = load_boundary(write_boundary(boundary_document))
    assert geometry.geom_type == "Polygon"
    assert geometry.srid == 4326
    assert metadata["status"] == "indicative"


def test_valid_multipolygon(boundary_document, write_boundary):
    geometry = boundary_document["features"][0]["geometry"]
    geometry["type"] = "MultiPolygon"
    geometry["coordinates"] = [geometry["coordinates"]]

    result, _ = load_boundary(write_boundary(boundary_document))
    assert result.geom_type == "MultiPolygon"


def test_rejects_wrong_crs(boundary_document, write_boundary):
    boundary_document["metadata"]["crs"] = "EPSG:3857"

    with pytest.raises(CommandError, match="CRS"):
        load_boundary(write_boundary(boundary_document))


def test_rejects_missing_metadata(boundary_document, write_boundary):
    del boundary_document["metadata"]

    with pytest.raises(CommandError, match="metadata"):
        load_boundary(write_boundary(boundary_document))


def test_rejects_multiple_features(boundary_document, write_boundary):
    boundary_document["features"] *= 2

    with pytest.raises(CommandError, match="Exactly one"):
        load_boundary(write_boundary(boundary_document))


def test_rejects_empty_collection(boundary_document, write_boundary):
    boundary_document["features"] = []

    with pytest.raises(CommandError, match="Exactly one"):
        load_boundary(write_boundary(boundary_document))


def test_rejects_point_geometry(boundary_document, write_boundary):
    boundary_document["features"][0]["geometry"] = {
        "type": "Point",
        "coordinates": [124.57, 12.08],
    }

    with pytest.raises(CommandError, match="Polygon"):
        load_boundary(write_boundary(boundary_document))


def test_rejects_invalid_polygon(boundary_document, write_boundary):
    boundary_document["features"][0]["geometry"]["coordinates"] = [
        [
            [124.57, 12.08],
            [124.58, 12.09],
            [124.58, 12.08],
            [124.57, 12.09],
            [124.57, 12.08],
        ]
    ]

    with pytest.raises(CommandError, match="Invalid boundary"):
        load_boundary(write_boundary(boundary_document))


def test_rejects_malformed_json(tmp_path):
    path = tmp_path / "invalid.geojson"
    path.write_text("{invalid", encoding="utf-8")

    with pytest.raises(CommandError, match="Unable to read"):
        load_boundary(path)


def test_rejects_missing_file(tmp_path):
    with pytest.raises(CommandError, match="Unable to read"):
        load_boundary(tmp_path / "missing.geojson")


def test_parser_has_no_version_conflict():
    parser = Command().create_parser(
        "manage.py",
        "import_boundary",
    )
    options = parser.parse_args(["boundary.geojson", "--boundary-version", "test-v1"])
    assert options.version == "test-v1"


def test_dry_run_never_registers(
    boundary_document,
    write_boundary,
    settings,
):
    settings.GIS_ENABLED = True
    output = StringIO()

    with patch("gis.management.commands.import_boundary.register_boundary") as register:
        call_command(
            "import_boundary",
            str(write_boundary(boundary_document)),
            stdout=output,
            skip_checks=True,
        )

    register.assert_not_called()
    assert "No boundary registered" in output.getvalue()


def test_apply_requires_explicit_arguments(
    boundary_document,
    write_boundary,
    settings,
):
    settings.GIS_ENABLED = True

    with pytest.raises(CommandError, match="Missing required"):
        call_command(
            "import_boundary",
            str(write_boundary(boundary_document)),
            "--apply",
            stdout=StringIO(),
            skip_checks=True,
        )


@pytest.fixture
def registration_arguments(boundary_document, write_boundary):
    from django.contrib.auth import get_user_model
    from django.contrib.auth.models import Permission
    from django.db import connection

    actor = get_user_model().objects.create_user(username="synthetic-import-operator")

    actor.user_permissions.add(
        Permission.objects.get(
            content_type__app_label="gis",
            codename="register_boundaryversion",
        )
    )

    boundary_document["metadata"].update(
        {
            "source_agency": "Synthetic test publisher",
            "source_date": "2026-12-11",
            "licence_url": "Synthetic test license",
            "source_url": "Synthetic test source",
        }
    )

    with connection.cursor() as cursor:
        cursor.execute("SELECT current_database()")
        database = cursor.fetchone()[0]

    return [
        str(write_boundary(boundary_document)),
        "--apply",
        "--actor",
        actor.username,
        "--scope",
        "synthetic-import-scope",
        "--boundary-version",
        "synthetic-v1",
        "--source-version",
        "synthetic-source-v1",
        "--staging-review",
        "Synthetic test review",
        "--metric-policy-version",
        "synthetic-metric/1",
        "--metric-acceptance",
        "Synthetic test acceptance",
        "--tolerance-policy-version",
        "synthetic-tolerance/1",
        "--tolerance-m",
        "1",
        "--confirm-database",
        database,
    ]


def execute_import(arguments):
    output = StringIO()

    call_command(
        "import_boundary",
        *arguments,
        stdout=output,
        skip_checks=True,
    )

    return output.getvalue()


@pytest.mark.django_db
def test_apply_registers_draft(registration_arguments):
    from django.db import connection

    from gis.models import BoundarySelection, BoundaryVersion

    output = execute_import(registration_arguments)

    with connection.cursor() as cursor:
        cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
        cursor.execute("SET CONSTRAINTS ALL DEFERRED")

    boundary = BoundaryVersion.objects.get(scope_key="synthetic-import-scope")

    assert boundary.approval_status == "draft"
    assert boundary.geometry.geom_type == "MultiPolygon"
    assert boundary.geometry.srid == 4326
    assert len(boundary.geometry_digest) == 64
    assert boundary.approved_at is None
    assert boundary.approved_by_id is None

    assert not BoundarySelection.objects.filter(scope_key=boundary.scope_key).exists()

    assert "Draft boundary registered" in output


@pytest.mark.django_db
def test_apply_records_audit_event(registration_arguments):
    from audit.models import AuditEvent
    from gis.models import BoundaryVersion

    execute_import(registration_arguments)

    boundary = BoundaryVersion.objects.get(scope_key="synthetic-import-scope")

    assert (
        AuditEvent.objects.filter(
            action="gis.boundary.register",
            target_id=boundary.pk,
            actor_id=boundary.created_by_id,
        ).count()
        == 1
    )


@pytest.mark.django_db
def test_apply_rejects_duplicate_version(registration_arguments):
    from gis.models import BoundaryVersion

    execute_import(registration_arguments)

    with pytest.raises(CommandError, match="already exists"):
        execute_import(registration_arguments)

    assert BoundaryVersion.objects.filter(scope_key="synthetic-import-scope").count() == 1


@pytest.mark.django_db
def test_apply_denies_unauthorized_actor(registration_arguments):
    from django.contrib.auth import get_user_model

    from gis.models import BoundaryVersion

    user = get_user_model().objects.create_user(username="synthetic-unauthorized-importer")

    arguments = registration_arguments.copy()
    arguments[arguments.index("--actor") + 1] = user.username

    with pytest.raises(CommandError, match="permission"):
        execute_import(arguments)

    assert not BoundaryVersion.objects.filter(scope_key="synthetic-import-scope").exists()


@pytest.mark.django_db
def test_apply_rejects_wrong_database(registration_arguments):
    from gis.models import BoundaryVersion

    arguments = registration_arguments.copy()
    arguments[arguments.index("--confirm-database") + 1] = "incorrect-synthetic-database"

    with pytest.raises(CommandError, match="confirmation"):
        execute_import(arguments)

    assert not BoundaryVersion.objects.filter(scope_key="synthetic-import-scope").exists()


def test_parser_preserves_tolerance_precision():
    from decimal import Decimal

    parser = Command().create_parser(
        "manage.py",
        "import_boundary",
    )

    options = parser.parse_args(["boundary.geojson", "--tolerance-m", "0.123456789"])

    assert isinstance(options.tolerance_m, Decimal)
    assert options.tolerance_m == Decimal("0.123456789")


def test_parser_rejects_nonnumeric_tolerance():
    parser = Command().create_parser(
        "manage.py",
        "import_boundary",
    )

    with pytest.raises(CommandError):
        parser.parse_args(["boundary.geojson", "--tolerance-m", "invalid"])


@pytest.mark.parametrize(
    "value",
    ["NaN", "Infinity", "-Infinity", "-1", "sNaN"],
)
def test_parser_rejects_invalid_metric_values(value):
    parser = Command().create_parser(
        "manage.py",
        "import_boundary",
    )

    with pytest.raises(CommandError):
        parser.parse_args(["boundary.geojson", "--tolerance-m", value])


def test_parser_accepts_zero_tolerance():
    from decimal import Decimal

    parser = Command().create_parser(
        "manage.py",
        "import_boundary",
    )

    options = parser.parse_args(["boundary.geojson", "--tolerance-m", "0"])

    assert options.tolerance_m == Decimal("0")


@pytest.mark.django_db
def test_apply_accepts_zero_tolerance(registration_arguments):
    from decimal import Decimal

    from gis.models import BoundaryVersion

    arguments = registration_arguments.copy()
    arguments[arguments.index("--tolerance-m") + 1] = "0"

    execute_import(arguments)

    boundary = BoundaryVersion.objects.get(scope_key="synthetic-import-scope")

    assert boundary.tolerance_m == Decimal("0")
    assert boundary.approval_status == "draft"
