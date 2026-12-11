"""Regression tests for GIS and non-GIS application startup."""

import os
import subprocess
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent

STARTUP_PROBE = """
import os

import django

django.setup()

from django.apps import apps
from django.conf import settings
from django.core.checks import ERROR, run_checks
from django.db import connection

expected_gis = os.environ["DJANGO_ENABLE_GIS"] == "true"

assert settings.GIS_ENABLED == expected_gis

labels = [
    app.label
    for app in apps.get_app_configs()
]

assert len(labels) == len(set(labels)), (
    "Duplicate application labels detected"
)

assert not apps.is_installed("django.contrib.gis")

if expected_gis:
    assert apps.is_installed("gis")
    assert apps.get_app_config("gis").name == "gis"

    assert (
        settings.DATABASES["default"]["ENGINE"]
        == "django.contrib.gis.db.backends.postgis"
    )

    expected_models = {
        "HousingLocation",
        "BoundaryVersion",
        "BoundarySelection",
        "BoundaryActivation",
        "LocationGeographicValidation",
    }

    registered_models = {
        model.__name__
        for model in apps.get_app_config("gis").get_models()
    }

    assert expected_models.issubset(registered_models)

    from django.contrib.gis.geos import Point

    point = Point(124.5922, 12.0715, srid=4326)

    assert point.srid == 4326

else:
    assert not apps.is_installed("gis")

    assert (
        settings.DATABASES["default"]["ENGINE"]
        == "django.db.backends.postgresql"
    )

errors = [
    str(issue)
    for issue in run_checks()
    if issue.level >= ERROR
]

assert not errors, errors

assert connection.connection is None, (
    "Application startup unexpectedly opened a database connection"
)

print("PASS: Application startup")
"""


def run_startup_probe(gis_enabled: bool) -> None:
    """Start Django in a fresh process with isolated settings."""

    environment = os.environ.copy()

    environment.update(
        {
            "DJANGO_SETTINGS_MODULE": "config.settings",
            "DJANGO_ENABLE_GIS": str(gis_enabled).lower(),
            "DJANGO_DEBUG": "false",
            "DJANGO_SECRET_KEY": "isolated-startup-regression-test",
            "DJANGO_TRUST_PROXY_SSL_HEADER": "false",
            "POSTGRES_DB": "unconnected_synthetic",
            "POSTGRES_USER": "unconnected",
            "POSTGRES_PASSWORD": "not-used",
            "POSTGRES_HOST": "127.0.0.1",
            "POSTGRES_PORT": "1",
            "PROJ_NETWORK": "OFF",
        }
    )

    result = subprocess.run(
        [sys.executable, "-c", STARTUP_PROBE],
        cwd=BACKEND_DIR,
        env=environment,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )

    assert result.returncode == 0, (
        f"Application startup failed.\n"
        f"GIS enabled: {gis_enabled}\n"
        f"Standard output:\n{result.stdout}\n"
        f"Standard error:\n{result.stderr}"
    )

    assert "PASS: Application startup" in result.stdout


def test_non_gis_application_startup():
    """The standard PostgreSQL application must initialize."""

    run_startup_probe(gis_enabled=False)


@pytest.mark.skipif(
    os.environ.get("DJANGO_ENABLE_GIS", "false").lower() != "true",
    reason="Native GIS acceptance environment is not enabled.",
)
def test_native_gis_application_startup():
    """The PostGIS application must initialize without label conflicts."""

    run_startup_probe(gis_enabled=True)
