"""Regression coverage for GIS migration-state normalization."""

import ast
import importlib
from pathlib import Path

import pytest
from django.conf import settings

MIGRATION = Path(__file__).parent / "migrations" / "0003_normalize_gis_model_state.py"


def test_migration_contains_only_state_operations():
    tree = ast.parse(MIGRATION.read_text(encoding="utf-8"))

    operations = [
        node
        for node in ast.walk(tree)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr == "SeparateDatabaseAndState"
    ]

    assert len(operations) == 1

    arguments = {keyword.arg: keyword.value for keyword in operations[0].keywords}

    assert isinstance(
        arguments["database_operations"],
        ast.List,
    )

    assert arguments["database_operations"].elts == []

    assert len(arguments["state_operations"].elts) == 6


@pytest.mark.skipif(
    not settings.GIS_ENABLED,
    reason="Requires native GIS model registration",
)
def test_native_migration_state_matches_models():
    from django.apps import apps
    from django.db.migrations.autodetector import (
        MigrationAutodetector,
    )
    from django.db.migrations.loader import MigrationLoader
    from django.db.migrations.state import ProjectState

    loader = MigrationLoader(None)

    detector = MigrationAutodetector(
        loader.project_state(),
        ProjectState.from_apps(apps),
    )

    changes = detector.changes(
        graph=loader.graph,
    )

    assert "gis" not in changes


@pytest.mark.skipif(
    not settings.GIS_ENABLED,
    reason="Requires native GIS model registration",
)
@pytest.mark.parametrize(
    "model_name",
    [
        "boundaryactivation",
        "boundaryselection",
        "boundaryversion",
        "locationgeographicvalidation",
    ],
)
def test_uuid_primary_key_state(model_name):
    from django.apps import apps
    from django.db.migrations.loader import MigrationLoader

    loader = MigrationLoader(None)

    state = loader.project_state()

    frozen = state.models[("gis", model_name)].fields["id"]

    current = apps.get_model(
        "gis",
        model_name,
    )._meta.get_field("id")

    assert frozen.primary_key
    assert frozen.serialize is False

    assert frozen.deconstruct()[1:] == current.deconstruct()[1:]


@pytest.mark.skipif(
    not settings.GIS_ENABLED,
    reason="Requires native GIS model registration",
)
@pytest.mark.parametrize(
    ("model_name", "table_name"),
    [
        (
            "postgisgeometrycolumns",
            "geometry_columns",
        ),
        (
            "postgisspatialrefsys",
            "spatial_ref_sys",
        ),
    ],
)
def test_postgis_metadata_remains_unmanaged(
    model_name,
    table_name,
):
    from django.db.migrations.loader import MigrationLoader

    loader = MigrationLoader(None)

    state = loader.project_state()

    model = state.models[("gis", model_name)]

    assert model.options["managed"] is False
    assert model.options["db_table"] == table_name


@pytest.mark.skipif(
    not settings.GIS_ENABLED,
    reason="Requires native GIS migration imports",
)
def test_normalization_has_no_database_operations():
    migration = importlib.import_module("gis.migrations.0003_normalize_gis_model_state")

    operations = migration.Migration.operations

    assert len(operations) == 1
    assert operations[0].database_operations == []
    assert len(operations[0].state_operations) == 6
