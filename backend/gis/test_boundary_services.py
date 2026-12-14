"""Synthetic native acceptance tests for boundary lifecycle services."""

from decimal import Decimal
from uuid import uuid4

import pytest
from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.db import connection
from rest_framework.exceptions import PermissionDenied, ValidationError

pytestmark = [
    pytest.mark.django_db,
    pytest.mark.skipif(
        not settings.GIS_ENABLED,
        reason="Requires native PostGIS",
    ),
]


def check_deferred():
    with connection.cursor() as cursor:
        cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
        cursor.execute("SET CONSTRAINTS ALL DEFERRED")


@pytest.fixture
def actor():
    user = get_user_model().objects.create_user(username="synthetic-boundary-operator")

    user.user_permissions.add(
        *Permission.objects.filter(
            content_type__app_label="gis",
            codename__in=(
                "register_boundaryversion",
                "approve_boundaryversion",
                "reject_boundaryversion",
                "activate_boundaryselection",
                "revalidate_location",
            ),
        )
    )

    return user


@pytest.fixture
def payload():
    from django.contrib.gis.geos import Polygon

    from .measurements import MEASUREMENT_METHOD

    return {
        "scope_key": "synthetic-test-scope",
        "version": "synthetic-v1",
        "geometry": Polygon(
            (
                (124.590, 12.070),
                (124.594, 12.070),
                (124.594, 12.074),
                (124.590, 12.074),
                (124.590, 12.070),
            ),
            srid=4326,
        ),
        "source_reference": "Synthetic test fixture",
        "provenance": {
            "publisher": "Synthetic test",
            "source_version": "test-v1",
            "source_date": "2026-12-08",
            "license_reference": "Synthetic fixture",
            "staging_review_reference": "Test-only review",
        },
        "metric_policy_version": "synthetic-metric/1",
        "tolerance_policy_version": "synthetic-tolerance/1",
        "metric_policy": {
            "adapter": MEASUREMENT_METHOD,
            "crs": "EPSG:4326",
            "units": "metres",
            "complete_ring_semantics": "Complete boundary rings",
            "acceptance_reference": "Synthetic tests only",
        },
        "tolerance_m": Decimal("1"),
    }


@pytest.fixture
def draft(actor, payload):
    from .boundary_services import register_boundary

    boundary = register_boundary(actor=actor, **payload)

    check_deferred()

    return boundary


@pytest.fixture
def approved(actor, draft):
    from .boundary_services import decide_boundary

    boundary = decide_boundary(
        actor=actor,
        boundary_id=draft.pk,
        scope_key=draft.scope_key,
        expected_digest=draft.geometry_digest,
        decision="approved",
        evidence_reference="Synthetic approval",
    )

    check_deferred()

    return boundary


def test_register_draft(draft):
    from audit.models import AuditEvent

    assert draft.approval_status == "draft"
    assert draft.geometry.geom_type == "MultiPolygon"
    assert len(draft.geometry_digest) == 64
    assert draft.approved_at is None

    assert (
        AuditEvent.objects.filter(
            action="gis.boundary.register",
            target_id=draft.pk,
        ).count()
        == 1
    )


def test_duplicate_version_conflicts(actor, draft, payload):
    from .boundary_services import register_boundary
    from .services import LocationConflict

    with pytest.raises(LocationConflict):
        register_boundary(actor=actor, **payload)


def test_superuser_without_explicit_capability_denied(payload):
    from .boundary_services import register_boundary

    user = get_user_model().objects.create_user(
        username="synthetic-superuser",
        is_superuser=True,
        is_staff=True,
    )

    with pytest.raises(PermissionDenied):
        register_boundary(actor=user, **payload)


def test_inactive_actor_denied(actor, payload):
    from .boundary_services import register_boundary

    get_user_model().objects.filter(pk=actor.pk).update(is_active=False)

    with pytest.raises(PermissionDenied):
        register_boundary(actor=actor, **payload)


@pytest.mark.parametrize(
    "group_name",
    ["Healthcare Administrators", "Health Workers"],
)
def test_health_only_actor_denied(actor, payload, group_name):
    from .boundary_services import register_boundary

    group, _ = Group.objects.get_or_create(name=group_name)

    actor.groups.add(group)

    with pytest.raises(PermissionDenied):
        register_boundary(actor=actor, **payload)


def test_approval_is_audited(approved, actor):
    from audit.models import AuditEvent

    assert approved.approval_status == "approved"
    assert approved.approved_by_id == actor.pk
    assert approved.approved_at == approved.decided_at

    assert (
        AuditEvent.objects.filter(
            action="gis.boundary.approve",
            target_id=approved.pk,
            actor=actor,
        ).count()
        == 1
    )


def test_terminal_decision_cannot_change(actor, approved):
    from .boundary_services import decide_boundary
    from .services import LocationConflict

    with pytest.raises(LocationConflict):
        decide_boundary(
            actor=actor,
            boundary_id=approved.pk,
            scope_key=approved.scope_key,
            expected_digest=approved.geometry_digest,
            decision="rejected",
            evidence_reference="Second decision",
        )


def test_rejection(actor, draft):
    from .boundary_services import decide_boundary

    result = decide_boundary(
        actor=actor,
        boundary_id=draft.pk,
        scope_key=draft.scope_key,
        expected_digest=draft.geometry_digest,
        decision="rejected",
        evidence_reference="Synthetic rejection",
    )

    check_deferred()

    assert result.approval_status == "rejected"
    assert result.approved_by_id is None
    assert result.rejection_evidence == "Synthetic rejection"


def test_draft_cannot_activate(actor, draft):
    from .boundary_services import select_boundary
    from .models import BoundarySelection

    with pytest.raises(ValidationError):
        select_boundary(
            actor=actor,
            scope_key=draft.scope_key,
            boundary_id=draft.pk,
            expected_revision=None,
            operation_id=uuid4(),
            reason="Attempt to activate draft",
        )

    assert not BoundarySelection.objects.filter(scope_key=draft.scope_key).exists()


def test_initialize_without_boundary(actor):
    from .boundary_services import select_boundary

    activation = select_boundary(
        actor=actor,
        scope_key="synthetic-empty-scope",
        boundary_id=None,
        expected_revision=None,
        operation_id=uuid4(),
        reason="Initialize without approved geometry",
    )

    check_deferred()

    assert activation.new_boundary_id is None
    assert activation.previous_revision is None
    assert activation.selection.active_boundary_id is None


def test_activate_approved_boundary(actor, approved):
    from .boundary_services import select_boundary

    activation = select_boundary(
        actor=actor,
        scope_key=approved.scope_key,
        boundary_id=approved.pk,
        expected_revision=None,
        operation_id=uuid4(),
        reason="Synthetic activation",
    )

    check_deferred()

    assert activation.new_boundary_id == approved.pk
    assert activation.selection.active_boundary_id == approved.pk
    assert activation.selection.revision == activation.new_revision


def test_exact_activation_retry(actor, approved):
    from audit.models import AuditEvent

    from .boundary_services import select_boundary

    command = {
        "actor": actor,
        "scope_key": approved.scope_key,
        "boundary_id": approved.pk,
        "expected_revision": None,
        "operation_id": uuid4(),
        "reason": "Synthetic activation",
    }

    first = select_boundary(**command)
    second = select_boundary(**command)

    check_deferred()

    assert first.pk == second.pk

    assert (
        AuditEvent.objects.filter(
            action="gis.boundary.activate",
            target_id=first.pk,
        ).count()
        == 1
    )


def test_changed_operation_payload_conflicts(actor, approved):
    from .boundary_services import select_boundary
    from .services import LocationConflict

    command = {
        "actor": actor,
        "scope_key": approved.scope_key,
        "boundary_id": approved.pk,
        "expected_revision": None,
        "operation_id": uuid4(),
        "reason": "Original reason",
    }

    select_boundary(**command)

    with pytest.raises(LocationConflict):
        select_boundary(**(command | {"reason": "Changed reason"}))

    check_deferred()


def test_deactivation_preserves_history(actor, approved):
    from .boundary_services import select_boundary
    from .models import BoundaryActivation, BoundarySelection

    first = select_boundary(
        actor=actor,
        scope_key=approved.scope_key,
        boundary_id=approved.pk,
        expected_revision=None,
        operation_id=uuid4(),
        reason="Activate",
    )

    second = select_boundary(
        actor=actor,
        scope_key=approved.scope_key,
        boundary_id=None,
        expected_revision=first.new_revision,
        operation_id=uuid4(),
        reason="Deactivate",
    )

    check_deferred()

    selection = BoundarySelection.objects.get(scope_key=approved.scope_key)

    assert selection.active_boundary_id is None
    assert second.previous_boundary_id == approved.pk
    assert second.new_revision != first.new_revision

    assert BoundaryActivation.objects.filter(selection=selection).count() == 2


def test_stale_selection_revision_conflicts(actor, approved):
    from .boundary_services import select_boundary
    from .services import LocationConflict

    select_boundary(
        actor=actor,
        scope_key=approved.scope_key,
        boundary_id=approved.pk,
        expected_revision=None,
        operation_id=uuid4(),
        reason="Activate",
    )

    with pytest.raises(LocationConflict):
        select_boundary(
            actor=actor,
            scope_key=approved.scope_key,
            boundary_id=None,
            expected_revision=uuid4(),
            operation_id=uuid4(),
            reason="Stale deactivation",
        )

    check_deferred()


def test_audit_failure_rolls_back_registration(
    actor,
    payload,
    monkeypatch,
):
    from . import boundary_services
    from .models import BoundaryVersion

    def fail_audit(**kwargs):
        raise RuntimeError("Synthetic audit failure")

    monkeypatch.setattr(
        boundary_services,
        "record_event",
        fail_audit,
    )

    with pytest.raises(RuntimeError):
        boundary_services.register_boundary(
            actor=actor,
            **payload,
        )

    assert not BoundaryVersion.objects.filter(
        scope_key=payload["scope_key"],
        version=payload["version"],
    ).exists()
