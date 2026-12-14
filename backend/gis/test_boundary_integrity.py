"""Native-only synthetic schema acceptance. Never a production boundary approval."""

import importlib
from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

import pytest
from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.core.exceptions import ValidationError
from django.db import DatabaseError, IntegrityError, connection, transaction
from django.db.migrations.exceptions import IrreversibleError
from django.db.models.deletion import ProtectedError
from django.utils import timezone

pytestmark = [
    pytest.mark.django_db,
    pytest.mark.skipif(not settings.GIS_ENABLED, reason="Requires real PostGIS, GDAL and GEOS"),
]


def check_deferred():
    with connection.cursor() as cursor:
        cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
        cursor.execute("SET CONSTRAINTS ALL DEFERRED")


def audited_create(model, action, audit_actor, **values):
    from audit.services import record_event

    with transaction.atomic():
        obj = model.objects.create(**values)
        record_event(
            action=action,
            target=obj,
            actor=audit_actor,
            metadata={"operation_id": str(values.get("operation_id", obj.pk))},
        )
        check_deferred()
    return obj


@pytest.fixture
def actor():
    actor = get_user_model().objects.create_user(username="synthetic-gis-schema")
    actor.user_permissions.add(
        *Permission.objects.filter(
            content_type__app_label="gis",
            codename__in=[
                "register_boundaryversion",
                "approve_boundaryversion",
                "reject_boundaryversion",
                "activate_boundaryselection",
                "revalidate_location",
            ],
        )
    )
    return actor


def draft(actor, **overrides):
    from django.contrib.gis.geos import MultiPolygon, Polygon

    from gis.models import BoundaryVersion

    geometry = MultiPolygon(Polygon(((0, 0), (1, 0), (1, 1), (0, 1), (0, 0))), srid=4326)
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT encode(sha256(ST_AsEWKB(ST_GeomFromEWKT(%s),'XDR')), 'hex')", [geometry.ewkt]
        )
        digest = cursor.fetchone()[0]
    values = dict(
        scope_key="synthetic-scope",
        version=str(uuid4()),
        geometry=geometry,
        geometry_digest=digest,
        digest_algorithm="sha256-ewkb-2d-v1",
        source_reference="Synthetic acceptance only",
        created_by=actor,
        provenance={
            key: "synthetic"
            for key in [
                "publisher",
                "source_version",
                "source_date",
                "license_reference",
                "staging_review_reference",
            ]
        },
        metric_policy={
            key: "synthetic"
            for key in ["adapter", "crs", "complete_ring_semantics", "acceptance_reference"]
        }
        | {"units": "metres"},
        algorithm_version="geographic-uncertainty/1",
        metric_policy_version="synthetic/1",
        tolerance_policy_version="synthetic/1",
        tolerance_m=Decimal("0.01"),
    )
    return audited_create(BoundaryVersion, "gis.boundary.register", actor, **(values | overrides))


def approve(boundary, actor, **overrides):
    from audit.services import record_event
    from gis.models import BoundaryVersion

    now = timezone.now()
    values = dict(
        approval_status="approved",
        approval_evidence="Synthetic approval only",
        approved_by=actor,
        approved_at=now,
        decided_by=actor,
        decided_at=now,
    )
    with transaction.atomic():
        BoundaryVersion.objects.filter(pk=boundary.pk).update(**(values | overrides))
        record_event(action="gis.boundary.approve", target=boundary, actor=actor)
        check_deferred()
    boundary.refresh_from_db()
    return boundary


@pytest.fixture
def approved(actor):
    return approve(draft(actor), actor)


@pytest.fixture
def selection(approved, actor):
    from gis.models import BoundaryActivation, BoundarySelection

    with transaction.atomic():
        selected = BoundarySelection.objects.create(
            scope_key=approved.scope_key,
            active_boundary=approved,
            changed_by=actor,
            changed_at=timezone.now(),
        )
        audited_create(
            BoundaryActivation,
            "gis.boundary.activate",
            actor,
            selection=selected,
            new_boundary=approved,
            new_revision=selected.revision,
            operation_id=uuid4(),
            actor=actor,
            reason="Synthetic activation",
            request_digest="0" * 64,
        )
    return selected


@pytest.fixture
def evidence_values(selection, approved, actor):
    from django.contrib.gis.geos import Point

    from gis.models import HousingLocation
    from households.models import HousingUnit

    unit = HousingUnit.objects.create(label="Synthetic schema housing")
    location = HousingLocation.objects.create(
        housing_unit=unit,
        point=Point(0.5, 0.5, srid=4326),
        source="Synthetic",
        source_crs="EPSG:4326",
        collection_method="Synthetic",
        accuracy_m=2,
    )
    return dict(
        operation_id=uuid4(),
        location=location,
        selection=selection,
        selection_revision=selection.revision,
        boundary_version=approved,
        classification="INSIDE",
        reason="INTERIOR_CLEARANCE",
        accuracy_m=2,
        accuracy_state="valid",
        center_inside=True,
        distance_to_boundary_m=10,
        measurement_state="valid",
        input_issue={},
        algorithm_version=approved.algorithm_version,
        metric_policy_version=approved.metric_policy_version,
        tolerance_policy_version=approved.tolerance_policy_version,
        tolerance_m=approved.tolerance_m,
        metric_evidence={
            "geometry_digest": approved.geometry_digest,
            "adapter_version": "synthetic/1",
            "postgis_version": "synthetic-test-fixture",
            "geos_version": "synthetic-test-fixture",
            "gdal_version": "synthetic-test-fixture",
            "metric_policy_version": approved.metric_policy_version,
        },
        request_digest="0" * 64,
        actor=actor,
    )


@pytest.fixture
def validation(evidence_values, actor):
    from gis.models import LocationGeographicValidation

    return audited_create(
        LocationGeographicValidation, "gis.location.validate", actor, **evidence_values
    )


@pytest.mark.parametrize(
    "overrides",
    [
        {"approved_by": None},
        {"approved_at": None},
        {"approval_evidence": " "},
        {"rejection_evidence": "cannot approve and reject"},
    ],
)
def test_invalid_approval_metadata_rejected(actor, overrides):
    boundary = draft(actor)
    with pytest.raises(DatabaseError), transaction.atomic():
        approve(boundary, actor, **overrides)


@pytest.mark.parametrize("other_scope", [False, True])
def test_unapproved_or_wrong_scope_cannot_activate(actor, other_scope):
    from gis.models import BoundarySelection

    boundary = draft(actor, scope_key="other" if other_scope else "synthetic-scope")
    if other_scope:
        approve(boundary, actor)
    with pytest.raises(DatabaseError), transaction.atomic():
        BoundarySelection.objects.create(
            scope_key="synthetic-scope",
            active_boundary=boundary,
            changed_by=actor,
            changed_at=timezone.now(),
        )


@pytest.mark.parametrize("terminal", [False, True])
def test_boundary_payload_and_terminal_decision_are_immutable(actor, terminal):
    from gis.models import BoundaryVersion

    boundary = draft(actor)
    if terminal:
        approve(boundary, actor)
    with pytest.raises(DatabaseError), transaction.atomic():
        BoundaryVersion.objects.filter(pk=boundary.pk).update(version="rewritten")


@pytest.mark.parametrize("field", ["accuracy_m", "distance_to_boundary_m", "tolerance_m"])
@pytest.mark.parametrize(
    "value", [Decimal("-1"), Decimal("NaN"), Decimal("Infinity"), Decimal("-Infinity")]
)
def test_invalid_numeric_evidence_rejected(evidence_values, actor, field, value):
    from gis.models import LocationGeographicValidation

    with (
        pytest.raises(DatabaseError if value.is_finite() else ValidationError),
        transaction.atomic(),
    ):
        audited_create(
            LocationGeographicValidation,
            "gis.location.validate",
            actor,
            **(evidence_values | {field: value}),
        )


@pytest.mark.parametrize(
    "changes",
    [
        {"reason": "EXTERIOR_CLEARANCE"},
        {"classification": "OUTSIDE", "reason": "EXTERIOR_CLEARANCE"},
        {
            "classification": "UNKNOWN",
            "reason": "MISSING_ACCURACY",
            "accuracy_state": "missing",
            "accuracy_m": None,
        },
        {"selection_revision": uuid4()},
        {"algorithm_version": "unknown/2"},
    ],
)
def test_inconsistent_evidence_rejected(evidence_values, actor, changes):
    from gis.models import LocationGeographicValidation

    with pytest.raises(DatabaseError), transaction.atomic():
        audited_create(
            LocationGeographicValidation,
            "gis.location.validate",
            actor,
            **(evidence_values | changes),
        )


@pytest.mark.parametrize("kind", ["validation", "activation"])
@pytest.mark.parametrize("delete", [False, True])
def test_history_is_append_only(validation, selection, kind, delete):
    target = validation if kind == "validation" else selection.activations.get()
    with pytest.raises(DatabaseError), transaction.atomic():
        queryset = type(target).objects.filter(pk=target.pk)
        if delete:
            queryset.delete()
        else:
            queryset.update(request_digest="1" * 64)


def test_protected_references_and_duplicate_operations(validation, evidence_values, actor):
    from gis.models import LocationGeographicValidation

    with pytest.raises(ProtectedError):
        validation.location.delete()
    with pytest.raises(ProtectedError):
        validation.boundary_version.delete()
    with pytest.raises(IntegrityError), transaction.atomic():
        audited_create(
            LocationGeographicValidation, "gis.location.validate", actor, **evidence_values
        )


def test_missing_audit_rolls_back_evidence(evidence_values):
    from gis.models import LocationGeographicValidation

    before = LocationGeographicValidation.objects.count()
    with pytest.raises(DatabaseError), transaction.atomic():
        LocationGeographicValidation.objects.create(**evidence_values)
        check_deferred()
    assert LocationGeographicValidation.objects.count() == before


def test_actor_without_explicit_capability_cannot_register():
    ordinary = get_user_model().objects.create_user(username="synthetic-unprivileged")
    with pytest.raises(DatabaseError), transaction.atomic():
        draft(ordinary)


def test_selection_requires_history_and_guarded_reverse_refuses_data(actor):
    from gis.models import BoundarySelection

    with pytest.raises(DatabaseError), transaction.atomic():
        BoundarySelection.objects.create(
            scope_key="synthetic-empty", changed_by=actor, changed_at=timezone.now()
        )
        check_deferred()
    draft(actor)
    migration = importlib.import_module("gis.migrations.0002_boundary_validation_evidence")
    with pytest.raises(IrreversibleError), transaction.atomic():
        migration.guard_reverse(None, SimpleNamespace(connection=connection))


def test_native_model_migration_state_has_no_drift():
    from django.apps import apps
    from django.db.migrations.autodetector import MigrationAutodetector
    from django.db.migrations.loader import MigrationLoader
    from django.db.migrations.state import ProjectState

    loader = MigrationLoader(None)
    changes = MigrationAutodetector(loader.project_state(), ProjectState.from_apps(apps)).changes(
        graph=loader.graph
    )
    assert "gis" not in changes


@pytest.mark.parametrize(
    "changes",
    [
        {"geometry_digest": "f" * 64},
        {"source_reference": " "},
        {"provenance": {}},
        {"tolerance_m": Decimal("NaN")},
    ],
)
def test_invalid_boundary_metadata_rejected(actor, changes):
    with (
        pytest.raises(
            ValidationError
            if isinstance(changes.get("tolerance_m"), Decimal)
            and not changes["tolerance_m"].is_finite()
            else DatabaseError
        ),
        transaction.atomic(),
    ):
        draft(actor, **changes)


def test_precision_loss_rejected_by_model_validation(evidence_values):
    from django.core.exceptions import ValidationError

    from gis.models import LocationGeographicValidation

    obj = LocationGeographicValidation(**(evidence_values | {"tolerance_m": Decimal("1e-21")}))
    with pytest.raises(ValidationError):
        obj.clean()


def test_protected_audit_event_cannot_be_modified(validation):
    from audit.models import AuditEvent

    with pytest.raises(DatabaseError), transaction.atomic():
        AuditEvent.objects.filter(target_id=validation.pk).update(action="rewritten")


def test_protected_audit_has_server_transaction_stamp(validation):
    from audit.models import AuditEvent

    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_current_xact_id()::text")
        transaction_id = cursor.fetchone()[0]
    event = AuditEvent.objects.get(target_id=validation.pk, action="gis.location.validate")
    assert event.metadata["gis_transaction"] == transaction_id
