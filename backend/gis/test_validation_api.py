"""Regression tests for the geographic validation API."""

from uuid import uuid4

import pytest

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.urls import reverse

from rest_framework.test import APIClient

from .boundary_services import select_boundary
from .models import LocationGeographicValidation
from .test_boundary_services import check_deferred
from .test_validation_services import location, selection
from .validation_api import READ_PERMISSIONS


pytest_plugins = ("gis.test_boundary_services",)

pytestmark = [
    pytest.mark.django_db,
    pytest.mark.skipif(
        not settings.GIS_ENABLED,
        reason="Requires native PostGIS",
    ),
]


def read_permissions():
    permissions = []

    for permission_name in READ_PERMISSIONS:
        app_label, codename = permission_name.split(".")

        permissions.append(
            Permission.objects.get(
                content_type__app_label=app_label,
                codename=codename,
            )
        )

    return permissions


def authenticated_client(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


@pytest.fixture
def endpoint(location):
    return reverse(
        "housing-location-geographic-validation",
        kwargs={"pk": location.pk},
    )


@pytest.fixture
def authorized_actor(actor):
    actor.user_permissions.add(*read_permissions())

    return get_user_model().objects.get(pk=actor.pk)


@pytest.fixture
def client_api(authorized_actor):
    return authenticated_client(authorized_actor)


@pytest.fixture
def configured_selection(selection, monkeypatch):
    monkeypatch.setenv(
        "BIMS_GIS_VALIDATION_SCOPE",
        selection.scope_key,
    )

    return selection


@pytest.fixture
def request_payload(configured_selection):
    return {
        "expected_selection_revision": str(
            configured_selection.revision
        ),
        "operation_id": str(uuid4()),
    }


def test_anonymous_read_denied(endpoint):
    response = APIClient().get(endpoint)

    assert response.status_code in (401, 403)


def test_anonymous_validation_denied(endpoint):
    response = APIClient().post(
        endpoint,
        {
            "expected_selection_revision": str(uuid4()),
            "operation_id": str(uuid4()),
        },
        format="json",
    )

    assert response.status_code in (401, 403)


def test_unprivileged_user_denied(endpoint):
    user = get_user_model().objects.create_user(
        username="synthetic-api-denied",
    )

    response = authenticated_client(user).get(endpoint)

    assert response.status_code == 403


def test_read_only_user_cannot_validate(
    endpoint,
    request_payload,
):
    user = get_user_model().objects.create_user(
        username="synthetic-api-read-only",
    )

    user.user_permissions.add(*read_permissions())

    client = authenticated_client(user)

    assert client.get(endpoint).status_code == 200

    response = client.post(
        endpoint,
        request_payload,
        format="json",
    )

    assert response.status_code == 403


def test_missing_scope_returns_unavailable(
    client_api,
    endpoint,
    monkeypatch,
):
    monkeypatch.delenv(
        "BIMS_GIS_VALIDATION_SCOPE",
        raising=False,
    )

    response = client_api.get(endpoint)

    assert response.status_code == 200
    assert response.data["available"] is False
    assert response.data["authoritative"] is False
    assert response.data["freshness"] == "UNAVAILABLE"

    assert (
        response.data["availability_reason"]
        == "SCOPE_NOT_CONFIGURED"
    )


def test_missing_scope_prevents_validation(
    client_api,
    endpoint,
    request_payload,
    monkeypatch,
):
    monkeypatch.delenv(
        "BIMS_GIS_VALIDATION_SCOPE",
        raising=False,
    )

    response = client_api.post(
        endpoint,
        request_payload,
        format="json",
    )

    assert response.status_code == 503

    assert not LocationGeographicValidation.objects.filter(
        operation_id=request_payload["operation_id"],
    ).exists()


def test_unknown_scope_is_unavailable(
    client_api,
    endpoint,
    monkeypatch,
):
    monkeypatch.setenv(
        "BIMS_GIS_VALIDATION_SCOPE",
        "synthetic-unconfigured-scope",
    )

    response = client_api.get(endpoint)

    assert response.status_code == 200
    assert response.data["available"] is False
    assert response.data["authoritative"] is False

    assert (
        response.data["availability_reason"]
        == "MISSING_SELECTION"
    )


def test_no_existing_evidence(
    client_api,
    endpoint,
    configured_selection,
):
    response = client_api.get(endpoint)

    assert response.status_code == 200
    assert response.data["available"] is True
    assert response.data["authoritative"] is False
    assert response.data["freshness"] == "NOT_VALIDATED"
    assert response.data["evidence"] is None


@pytest.mark.parametrize(
    "field,value",
    [
        ("scope_key", "synthetic-other-scope"),
        ("tolerance_m", 100),
        ("boundary_version_id", str(uuid4())),
        ("classification", "INSIDE"),
        ("location_id", str(uuid4())),
    ],
)
def test_client_cannot_override_authoritative_inputs(
    client_api,
    endpoint,
    request_payload,
    field,
    value,
):
    response = client_api.post(
        endpoint,
        request_payload | {field: value},
        format="json",
    )

    assert response.status_code == 400
    assert field in response.data


@pytest.mark.parametrize(
    "field",
    [
        "expected_selection_revision",
        "operation_id",
    ],
)
def test_invalid_uuid_rejected(
    client_api,
    endpoint,
    request_payload,
    field,
):
    response = client_api.post(
        endpoint,
        request_payload | {field: "invalid-uuid"},
        format="json",
    )

    assert response.status_code == 400
    assert field in response.data


def test_validation_creates_current_evidence(
    client_api,
    endpoint,
    request_payload,
    location,
):
    response = client_api.post(
        endpoint,
        request_payload,
        format="json",
    )

    assert response.status_code == 200

    check_deferred()

    assert response.data["available"] is True
    assert response.data["freshness"] == "CURRENT"
    assert response.data["authoritative"] is True

    evidence = response.data["evidence"]

    assert evidence["classification"] == "INSIDE"
    assert evidence["location_id"] == str(location.pk)

    assert LocationGeographicValidation.objects.filter(
        operation_id=request_payload["operation_id"],
        location=location,
    ).count() == 1


def test_saved_evidence_can_be_retrieved(
    client_api,
    endpoint,
    request_payload,
):
    created = client_api.post(
        endpoint,
        request_payload,
        format="json",
    )

    assert created.status_code == 200

    retrieved = client_api.get(endpoint)

    assert retrieved.status_code == 200
    assert retrieved.data["freshness"] == "CURRENT"

    assert (
        retrieved.data["evidence"]["id"]
        == created.data["evidence"]["id"]
    )


def test_exact_operation_retry_is_idempotent(
    client_api,
    endpoint,
    request_payload,
):
    first = client_api.post(
        endpoint,
        request_payload,
        format="json",
    )

    second = client_api.post(
        endpoint,
        request_payload,
        format="json",
    )

    assert first.status_code == 200
    assert second.status_code == 200

    assert (
        first.data["evidence"]["id"]
        == second.data["evidence"]["id"]
    )

    assert LocationGeographicValidation.objects.filter(
        operation_id=request_payload["operation_id"],
    ).count() == 1


def test_changed_operation_payload_conflicts(
    client_api,
    endpoint,
    request_payload,
):
    first = client_api.post(
        endpoint,
        request_payload,
        format="json",
    )

    assert first.status_code == 200

    second = client_api.post(
        endpoint,
        request_payload | {
            "expected_selection_revision": str(uuid4()),
        },
        format="json",
    )

    assert second.status_code == 409


def test_stale_selection_revision_conflicts(
    client_api,
    endpoint,
    request_payload,
):
    response = client_api.post(
        endpoint,
        request_payload | {
            "expected_selection_revision": str(uuid4()),
        },
        format="json",
    )

    assert response.status_code == 409


def test_boundary_reactivation_marks_evidence_stale(
    client_api,
    endpoint,
    request_payload,
    authorized_actor,
    configured_selection,
    approved,
):
    first = client_api.post(
        endpoint,
        request_payload,
        format="json",
    )

    assert first.status_code == 200

    activation = select_boundary(
        actor=authorized_actor,
        scope_key=configured_selection.scope_key,
        boundary_id=approved.pk,
        expected_revision=configured_selection.revision,
        operation_id=uuid4(),
        reason="Synthetic API reactivation",
    )

    check_deferred()

    response = client_api.get(endpoint)

    assert response.status_code == 200
    assert response.data["freshness"] == "STALE"
    assert response.data["authoritative"] is False

    assert (
        "SELECTION_REVISION_CHANGED"
        in response.data["stale_reasons"]
    )

    revalidated = client_api.post(
        endpoint,
        {
            "expected_selection_revision": str(
                activation.new_revision
            ),
            "operation_id": str(uuid4()),
        },
        format="json",
    )

    assert revalidated.status_code == 200
    assert revalidated.data["freshness"] == "CURRENT"

    assert (
        revalidated.data["evidence"]["id"]
        != first.data["evidence"]["id"]
    )


def test_validation_does_not_change_staff_verification(
    client_api,
    endpoint,
    request_payload,
    location,
):
    original_status = location.verification_status

    response = client_api.post(
        endpoint,
        request_payload,
        format="json",
    )

    assert response.status_code == 200

    location.refresh_from_db()

    assert location.verification_status == original_status


# =========================================================
# Explicit authorization and response protection
# =========================================================


def test_superuser_without_explicit_permissions_denied(
    endpoint,
):
    user = get_user_model().objects.create_user(
        username="synthetic-unassigned-superuser",
        is_staff=True,
        is_superuser=True,
    )

    response = authenticated_client(user).get(endpoint)

    assert response.status_code == 403


def test_superuser_with_explicit_read_permissions_allowed(
    endpoint,
):
    user = get_user_model().objects.create_user(
        username="synthetic-authorized-superuser",
        is_staff=True,
        is_superuser=True,
    )

    user.user_permissions.add(*read_permissions())

    response = authenticated_client(user).get(endpoint)

    assert response.status_code == 200


def test_group_assigned_read_permissions_allowed(endpoint):
    user = get_user_model().objects.create_user(
        username="synthetic-group-reader",
    )

    group = Group.objects.create(
        name="Synthetic GIS Readers",
    )

    group.permissions.add(*read_permissions())
    user.groups.add(group)

    response = authenticated_client(user).get(endpoint)

    assert response.status_code == 200


@pytest.mark.parametrize(
    "group_name",
    [
        "Healthcare Administrators",
        "Health Workers",
    ],
)
def test_restricted_healthcare_groups_denied(
    client_api,
    endpoint,
    authorized_actor,
    request_payload,
    group_name,
):
    group, _ = Group.objects.get_or_create(
        name=group_name,
    )

    authorized_actor.groups.add(group)

    assert client_api.get(endpoint).status_code == 403

    response = client_api.post(
        endpoint,
        request_payload,
        format="json",
    )

    assert response.status_code == 403

    assert not LocationGeographicValidation.objects.filter(
        operation_id=request_payload["operation_id"],
    ).exists()


def test_revoked_read_permission_denied(
    client_api,
    endpoint,
    authorized_actor,
):
    assert client_api.get(endpoint).status_code == 200

    permission = Permission.objects.get(
        content_type__app_label="gis",
        codename="view_locationgeographicvalidation",
    )

    authorized_actor.user_permissions.remove(permission)

    assert client_api.get(endpoint).status_code == 403


def test_deactivated_account_denied(
    client_api,
    endpoint,
    authorized_actor,
):
    assert client_api.get(endpoint).status_code == 200

    get_user_model().objects.filter(
        pk=authorized_actor.pk,
    ).update(is_active=False)

    assert client_api.get(endpoint).status_code == 403


def test_get_response_cannot_be_cached(
    client_api,
    endpoint,
):
    response = client_api.get(endpoint)

    assert response.status_code == 200
    assert "no-store" in response["Cache-Control"]
    assert "private" in response["Cache-Control"]


def test_post_response_cannot_be_cached(
    client_api,
    endpoint,
    request_payload,
):
    response = client_api.post(
        endpoint,
        request_payload,
        format="json",
    )

    assert response.status_code == 200
    assert "no-store" in response["Cache-Control"]
    assert "private" in response["Cache-Control"]


def test_unavailable_response_cannot_be_cached(
    client_api,
    endpoint,
    request_payload,
    monkeypatch,
):
    monkeypatch.delenv(
        "BIMS_GIS_VALIDATION_SCOPE",
        raising=False,
    )

    response = client_api.post(
        endpoint,
        request_payload,
        format="json",
    )

    assert response.status_code == 503
    assert "no-store" in response["Cache-Control"]


def test_inactive_housing_unit_is_unavailable(
    client_api,
    endpoint,
    configured_selection,
    location,
):
    unit = location.housing_unit

    unit.is_active = False
    unit.save(update_fields=["is_active"])

    response = client_api.get(endpoint)

    assert response.status_code == 200
    assert response.data["available"] is False
    assert response.data["authoritative"] is False
    assert response.data["freshness"] == "UNAVAILABLE"

    assert (
        response.data["availability_reason"]
        == "INACTIVE_HOUSING_UNIT"
    )