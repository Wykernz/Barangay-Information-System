"""Native geographic validation service acceptance tests."""

from decimal import Decimal
from uuid import uuid4

import pytest
from django.conf import settings
from django.contrib.auth import get_user_model
from rest_framework.exceptions import PermissionDenied, ValidationError

pytest_plugins = ("gis.test_boundary_services",)

pytestmark = [
    pytest.mark.django_db,
    pytest.mark.skipif(
        not settings.GIS_ENABLED,
        reason="Requires native PostGIS",
    ),
]


@pytest.fixture
def selection(actor, approved):
    from .boundary_services import select_boundary
    from .test_boundary_services import check_deferred

    activation = select_boundary(
        actor=actor,
        scope_key=approved.scope_key,
        boundary_id=approved.pk,
        expected_revision=None,
        operation_id=uuid4(),
        reason="Synthetic validation boundary",
    )

    check_deferred()

    return activation.selection


def create_location(
    *,
    longitude=124.592,
    latitude=12.072,
    accuracy=Decimal("5"),
    unit=None,
):
    from django.contrib.gis.geos import Point

    from households.models import HousingUnit

    from .models import HousingLocation

    if unit is None:
        unit = HousingUnit.objects.create(label=f"Synthetic property {uuid4().hex[:8]}")

    return HousingLocation.objects.create(
        housing_unit=unit,
        point=Point(
            longitude,
            latitude,
            srid=4326,
        ),
        source="Synthetic GPS",
        source_crs="EPSG:4326",
        collection_method="Synthetic test",
        accuracy_m=accuracy,
    )


@pytest.fixture
def location():
    return create_location()


@pytest.fixture
def command(actor, selection, location):
    return {
        "actor": actor,
        "scope_key": selection.scope_key,
        "housing_unit_id": location.housing_unit_id,
        "expected_location_id": location.pk,
        "expected_selection_revision": selection.revision,
        "operation_id": uuid4(),
    }


def evaluate(command):
    from .test_boundary_services import check_deferred
    from .validation_services import validate_housing_location

    evidence = validate_housing_location(**command)

    check_deferred()

    evidence.refresh_from_db()

    return evidence


@pytest.mark.parametrize(
    "longitude,latitude,accuracy,expected,reason",
    [
        (
            124.592,
            12.072,
            Decimal("5"),
            "INSIDE",
            "INTERIOR_CLEARANCE",
        ),
        (
            124.600,
            12.072,
            Decimal("5"),
            "OUTSIDE",
            "EXTERIOR_CLEARANCE",
        ),
        (
            124.590,
            12.072,
            Decimal("5"),
            "UNCERTAIN",
            "ON_BOUNDARY",
        ),
        (
            124.59001,
            12.072,
            Decimal("10"),
            "UNCERTAIN",
            "TOUCHES_OR_CROSSES_BOUNDARY",
        ),
        (
            124.592,
            12.072,
            None,
            "UNKNOWN",
            "MISSING_ACCURACY",
        ),
        (
            124.592,
            12.072,
            Decimal("0"),
            "INSIDE",
            "INTERIOR_CLEARANCE",
        ),
    ],
)
def test_geographic_classification(
    actor,
    selection,
    longitude,
    latitude,
    accuracy,
    expected,
    reason,
):
    location = create_location(
        longitude=longitude,
        latitude=latitude,
        accuracy=accuracy,
    )

    evidence = evaluate(
        {
            "actor": actor,
            "scope_key": selection.scope_key,
            "housing_unit_id": location.housing_unit_id,
            "expected_location_id": location.pk,
            "expected_selection_revision": selection.revision,
            "operation_id": uuid4(),
        }
    )

    assert evidence.classification == expected
    assert evidence.reason == reason
    assert evidence.location_id == location.pk
    assert evidence.accuracy_m == accuracy

    if accuracy is None:
        assert evidence.accuracy_state == "missing"
        assert evidence.measurement_state == "missing"
        assert evidence.distance_to_boundary_m is None
    else:
        assert evidence.accuracy_state == "valid"
        assert evidence.measurement_state == "valid"
        assert evidence.distance_to_boundary_m is not None


def test_native_runtime_evidence(command, approved):
    from .measurements import MEASUREMENT_METHOD

    evidence = evaluate(command)

    assert evidence.boundary_version_id == approved.pk

    assert evidence.metric_evidence["geometry_digest"] == approved.geometry_digest

    assert evidence.metric_evidence["adapter_version"] == MEASUREMENT_METHOD

    for key in (
        "postgis_version",
        "geos_version",
        "gdal_version",
    ):
        assert evidence.metric_evidence[key]


def test_validation_creates_audit_event(command):
    from audit.models import AuditEvent

    evidence = evaluate(command)

    assert (
        AuditEvent.objects.filter(
            action="gis.location.validate",
            target_id=evidence.pk,
            actor=command["actor"],
        ).count()
        == 1
    )


def test_exact_operation_retry(command):
    from .models import LocationGeographicValidation

    first = evaluate(command)
    second = evaluate(command)

    assert first.pk == second.pk

    assert (
        LocationGeographicValidation.objects.filter(operation_id=command["operation_id"]).count()
        == 1
    )


def test_changed_operation_payload_conflicts(command):
    from .services import LocationConflict

    evaluate(command)

    with pytest.raises(LocationConflict):
        evaluate(command | {"expected_location_id": uuid4()})


def test_stale_location_revision_conflicts(command):
    from .services import LocationConflict

    with pytest.raises(LocationConflict):
        evaluate(command | {"expected_location_id": uuid4()})


def test_stale_boundary_revision_conflicts(command):
    from .services import LocationConflict

    with pytest.raises(LocationConflict):
        evaluate(command | {"expected_selection_revision": uuid4()})


def test_unauthorized_account_denied(command):
    user = get_user_model().objects.create_user(username="synthetic-validation-denied")

    with pytest.raises(PermissionDenied):
        evaluate(command | {"actor": user})


def test_implicit_superuser_permission_denied(command):
    user = get_user_model().objects.create_user(
        username="synthetic-validation-superuser",
        is_superuser=True,
        is_staff=True,
    )

    with pytest.raises(PermissionDenied):
        evaluate(command | {"actor": user})


def test_inactive_actor_denied(command):
    actor = command["actor"]

    get_user_model().objects.filter(pk=actor.pk).update(is_active=False)

    with pytest.raises(PermissionDenied):
        evaluate(command)


def test_current_evidence_is_fresh(
    command,
    location,
    selection,
):
    from .validation_services import validation_stale_reasons

    evidence = evaluate(command)

    assert (
        validation_stale_reasons(
            evidence=evidence,
            current_location=location,
            selection=selection,
        )
        == ()
    )


def test_reactivation_invalidates_previous_evidence(
    actor,
    approved,
    selection,
    location,
    command,
):
    from .boundary_services import select_boundary
    from .validation_services import validation_stale_reasons

    first = evaluate(command)

    activation = select_boundary(
        actor=actor,
        scope_key=selection.scope_key,
        boundary_id=approved.pk,
        expected_revision=selection.revision,
        operation_id=uuid4(),
        reason="Synthetic reactivation",
    )

    selection.refresh_from_db()

    reasons = validation_stale_reasons(
        evidence=first,
        current_location=location,
        selection=selection,
    )

    assert "SELECTION_REVISION_CHANGED" in reasons

    second = evaluate(
        command
        | {
            "expected_selection_revision": activation.new_revision,
            "operation_id": uuid4(),
        }
    )

    assert second.pk != first.pk

    assert second.selection_revision != first.selection_revision

    first.refresh_from_db()

    assert first.selection_revision == command["expected_selection_revision"]


def test_new_boundary_version_requires_revalidation(
    actor,
    payload,
    selection,
    location,
    command,
):
    from .boundary_services import (
        decide_boundary,
        register_boundary,
        select_boundary,
    )
    from .validation_services import validation_stale_reasons

    first = evaluate(command)

    second_boundary = register_boundary(
        actor=actor,
        **(
            payload
            | {
                "version": "synthetic-v2",
                "tolerance_policy_version": "synthetic-tolerance/2",
                "tolerance_m": Decimal("2"),
            }
        ),
    )

    second_boundary = decide_boundary(
        actor=actor,
        boundary_id=second_boundary.pk,
        scope_key=second_boundary.scope_key,
        expected_digest=second_boundary.geometry_digest,
        decision="approved",
        evidence_reference="Synthetic second approval",
    )

    activation = select_boundary(
        actor=actor,
        scope_key=selection.scope_key,
        boundary_id=second_boundary.pk,
        expected_revision=selection.revision,
        operation_id=uuid4(),
        reason="Synthetic boundary replacement",
    )

    selection.refresh_from_db()

    reasons = validation_stale_reasons(
        evidence=first,
        current_location=location,
        selection=selection,
    )

    assert "BOUNDARY_VERSION_CHANGED" in reasons
    assert "SELECTION_REVISION_CHANGED" in reasons
    assert "TOLERANCE_POLICY_CHANGED" in reasons
    assert "TOLERANCE_CHANGED" in reasons

    second = evaluate(
        command
        | {
            "expected_selection_revision": activation.new_revision,
            "operation_id": uuid4(),
        }
    )

    assert second.boundary_version_id == second_boundary.pk
    assert second.tolerance_m == Decimal("2")
    assert second.pk != first.pk


def test_deactivated_boundary_does_not_remove_location(
    actor,
    selection,
    location,
    command,
):
    from .boundary_services import select_boundary
    from .models import HousingLocation
    from .validation_services import validation_stale_reasons

    evidence = evaluate(command)

    activation = select_boundary(
        actor=actor,
        scope_key=selection.scope_key,
        boundary_id=None,
        expected_revision=selection.revision,
        operation_id=uuid4(),
        reason="Synthetic deactivation",
    )

    selection.refresh_from_db()

    reasons = validation_stale_reasons(
        evidence=evidence,
        current_location=location,
        selection=selection,
    )

    assert "BOUNDARY_VERSION_CHANGED" in reasons

    with pytest.raises(ValidationError) as error:
        evaluate(
            command
            | {
                "expected_selection_revision": activation.new_revision,
                "operation_id": uuid4(),
            }
        )

    assert error.value.detail["classification"] == "UNKNOWN"
    assert error.value.detail["reason"] == "MISSING_BOUNDARY"

    assert HousingLocation.objects.filter(pk=location.pk).exists()


def test_retry_after_boundary_change_returns_original(
    actor,
    selection,
    command,
):
    from .boundary_services import select_boundary

    first = evaluate(command)

    select_boundary(
        actor=actor,
        scope_key=selection.scope_key,
        boundary_id=None,
        expected_revision=selection.revision,
        operation_id=uuid4(),
        reason="Synthetic deactivation after validation",
    )

    replay = evaluate(command)

    assert replay.pk == first.pk


def test_measurement_failure_returns_unknown(
    command,
    monkeypatch,
):
    from . import validation_services
    from .measurements import MeasurementError

    def fail_measurement(**kwargs):
        raise MeasurementError("Synthetic measurement failure")

    monkeypatch.setattr(
        validation_services,
        "measure_location",
        fail_measurement,
    )

    evidence = evaluate(command)

    assert evidence.classification == "UNKNOWN"
    assert evidence.reason == "INVALID_MEASUREMENT"
    assert evidence.measurement_state == "invalid"
    assert evidence.distance_to_boundary_m is None


def test_audit_failure_rolls_back_evidence(
    command,
    monkeypatch,
):
    from . import validation_services
    from .models import LocationGeographicValidation

    def fail_audit(**kwargs):
        raise RuntimeError("Synthetic audit failure")

    monkeypatch.setattr(
        validation_services,
        "record_event",
        fail_audit,
    )

    with pytest.raises(RuntimeError):
        validation_services.validate_housing_location(**command)

    assert not LocationGeographicValidation.objects.filter(
        operation_id=command["operation_id"]
    ).exists()


def test_classification_does_not_verify_location(
    command,
    location,
):
    original_status = location.verification_status

    evidence = evaluate(command)

    location.refresh_from_db()

    assert evidence.classification == "INSIDE"

    assert location.verification_status == original_status
