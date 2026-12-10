"""Native authorization and metadata tests for authoritative boundary status."""

import pytest
from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from rest_framework.test import APIClient

from .validation_api import READ_PERMISSIONS

pytest_plugins = ("gis.test_validation_services", "gis.test_boundary_services")
pytestmark = [
    pytest.mark.django_db,
    pytest.mark.skipif(not settings.GIS_ENABLED, reason="Requires native PostGIS"),
]

ENDPOINT = "/api/v1/gis/boundary-status/"


def reader():
    user = get_user_model().objects.create_user(username="synthetic-boundary-reader")
    for permission_name in READ_PERMISSIONS:
        app_label, codename = permission_name.split(".")
        user.user_permissions.add(
            Permission.objects.get(content_type__app_label=app_label, codename=codename)
        )
    return user


def test_boundary_status_requires_explicit_read_permissions():
    assert APIClient().get(ENDPOINT).status_code in (401, 403)
    client = APIClient()
    client.force_authenticate(get_user_model().objects.create_user(username="synthetic-denied"))
    assert client.get(ENDPOINT).status_code == 403


def test_boundary_status_fails_closed_without_configured_scope():
    client = APIClient()
    client.force_authenticate(reader())
    response = client.get(ENDPOINT)
    assert response.status_code == 200
    assert response.data == {
        "available": False,
        "reason": "SCOPE_NOT_CONFIGURED",
        "selection_revision": None,
        "boundary_version_id": None,
        "version": None,
        "geometry_digest": None,
    }


def test_boundary_status_reports_only_approved_active_metadata(selection, monkeypatch):
    monkeypatch.setenv("BIMS_GIS_VALIDATION_SCOPE", selection.scope_key)
    client = APIClient()
    client.force_authenticate(reader())
    response = client.get(ENDPOINT)
    assert response.status_code == 200
    assert response.data["available"] is True
    assert response.data["reason"] is None
    assert response.data["selection_revision"] == selection.revision
    assert response.data["boundary_version_id"] == selection.active_boundary_id
    assert response.data["version"] == selection.active_boundary.version
    assert response.data["geometry_digest"] == selection.active_boundary.geometry_digest
