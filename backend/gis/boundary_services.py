"""Transactional boundary lifecycle services."""

import hashlib
import json
from decimal import Decimal
from uuid import UUID, uuid4

from django.contrib.gis.geos import MultiPolygon, Polygon
from django.db import IntegrityError, connection, transaction
from django.utils import timezone
from rest_framework.exceptions import (
    NotFound,
    PermissionDenied,
    ValidationError,
)

from accounts.models import User
from audit.services import record_event

from .classification import ALGORITHM_VERSION, validate_metric
from .measurements import MEASUREMENT_METHOD, validate_boundary
from .models import BoundaryActivation, BoundarySelection, BoundaryVersion
from .services import LocationConflict

CAPABILITIES = frozenset(
    {
        "register_boundaryversion",
        "approve_boundaryversion",
        "reject_boundaryversion",
        "activate_boundaryselection",
        "revalidate_location",
    }
)


def require_capability(
    *,
    actor: User,
    capability: str,
) -> User:
    """Require an explicit database-backed GIS capability."""

    if capability not in CAPABILITIES:
        raise PermissionDenied("Unsupported GIS capability.")

    if not getattr(actor, "is_authenticated", False):
        raise PermissionDenied("Authentication is required.")

    current = User.objects.filter(
        pk=actor.pk,
        is_active=True,
    ).first()

    if current is None:
        raise PermissionDenied("An active account is required.")

    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT public.bims_gis_actor_can(%s, %s)",
            [current.pk, capability],
        )
        allowed = cursor.fetchone()[0]

    if allowed is not True:
        raise PermissionDenied("Explicit GIS permission is required.")

    return current


def required_text(
    value: str,
    *,
    field: str,
    max_length: int = 100,
) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValidationError({field: "This field is required."})

    value = value.strip()

    if len(value) > max_length:
        raise ValidationError({field: f"Maximum length is {max_length} characters."})

    return value


def required_document(
    document: dict,
    *,
    fields: tuple[str, ...],
    name: str,
) -> dict:
    if not isinstance(document, dict):
        raise ValidationError({name: "An object is required."})

    return {
        field: required_text(
            document.get(field),
            field=f"{name}.{field}",
            max_length=2000,
        )
        for field in fields
    }


def request_digest(payload: dict) -> str:
    encoded = json.dumps(
        payload,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
        allow_nan=False,
    ).encode("utf-8")

    return hashlib.sha256(encoded).hexdigest()


def storage_metric(value, *, field: str) -> Decimal:
    """Validate exact numeric storage without silent rounding."""

    try:
        metric = validate_metric(value, field=field)
    except ValueError as exc:
        raise ValidationError({field: str(exc)}) from exc

    model_field = BoundaryVersion._meta.get_field("tolerance_m")

    try:
        model_field.run_validators(metric)
    except Exception as exc:
        from django.core.exceptions import ValidationError as DjangoValidationError

        if isinstance(exc, DjangoValidationError):
            raise ValidationError({field: exc.messages}) from exc
        raise

    return metric


def geometry_digest(geometry: MultiPolygon) -> str:
    """Calculate the same stored-content digest as the database guard."""

    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT encode(
                sha256(
                    public.ST_AsEWKB(
                        public.ST_GeomFromEWKB(%s),
                        'XDR'
                    )
                ),
                'hex'
            )
            """,
            [bytes(geometry.ewkb)],
        )

        return cursor.fetchone()[0]


@transaction.atomic
def register_boundary(
    *,
    actor: User,
    scope_key: str,
    version: str,
    geometry: Polygon | MultiPolygon,
    source_reference: str,
    provenance: dict,
    metric_policy_version: str,
    tolerance_policy_version: str,
    metric_policy: dict,
    tolerance_m: Decimal,
) -> BoundaryVersion:
    """Register an immutable draft; registration never grants approval."""

    actor = require_capability(
        actor=actor,
        capability="register_boundaryversion",
    )

    scope_key = required_text(scope_key, field="scope_key")
    version = required_text(version, field="version")

    try:
        validate_boundary(geometry)
    except ValueError as exc:
        raise ValidationError({"geometry": str(exc)}) from exc

    if isinstance(geometry, Polygon):
        geometry = MultiPolygon(geometry.clone(), srid=4326)
    else:
        geometry = geometry.clone()

    provenance = required_document(
        provenance,
        fields=(
            "publisher",
            "source_version",
            "source_date",
            "license_reference",
            "staging_review_reference",
        ),
        name="provenance",
    )

    metric_policy = required_document(
        metric_policy,
        fields=(
            "adapter",
            "crs",
            "units",
            "complete_ring_semantics",
            "acceptance_reference",
        ),
        name="metric_policy",
    )

    if (
        metric_policy["adapter"] != MEASUREMENT_METHOD
        or metric_policy["crs"] != "EPSG:4326"
        or metric_policy["units"] != "metres"
    ):
        raise ValidationError({"metric_policy": "Unsupported measurement policy."})

    boundary = BoundaryVersion(
        scope_key=scope_key,
        version=version,
        geometry=geometry,
        geometry_digest=geometry_digest(geometry),
        digest_algorithm="sha256-ewkb-2d-v1",
        source_reference=required_text(
            source_reference,
            field="source_reference",
            max_length=4000,
        ),
        provenance=provenance,
        approval_status="draft",
        algorithm_version=ALGORITHM_VERSION,
        metric_policy_version=required_text(
            metric_policy_version,
            field="metric_policy_version",
        ),
        tolerance_policy_version=required_text(
            tolerance_policy_version,
            field="tolerance_policy_version",
        ),
        metric_policy=metric_policy,
        tolerance_m=storage_metric(
            tolerance_m,
            field="tolerance_m",
        ),
        created_by=actor,
    )

    try:
        with transaction.atomic():
            boundary.save(force_insert=True)
    except IntegrityError as exc:
        if getattr(exc.__cause__, "sqlstate", None) != "23505":
            raise

        raise LocationConflict("This boundary version already exists.") from exc

    record_event(
        action="gis.boundary.register",
        target=boundary,
        actor=actor,
        metadata={
            "scope_key": scope_key,
            "version": version,
            "geometry_digest": boundary.geometry_digest,
        },
    )

    return boundary


@transaction.atomic
def decide_boundary(
    *,
    actor: User,
    boundary_id: UUID,
    scope_key: str,
    expected_digest: str,
    decision: str,
    evidence_reference: str,
) -> BoundaryVersion:
    """Approve or reject a draft without changing its geometry."""

    if decision not in ("approved", "rejected"):
        raise ValidationError({"decision": "Choose approved or rejected."})

    capability = "approve_boundaryversion" if decision == "approved" else "reject_boundaryversion"

    actor = require_capability(
        actor=actor,
        capability=capability,
    )

    evidence_reference = required_text(
        evidence_reference,
        field="evidence_reference",
        max_length=4000,
    )

    boundary = (
        BoundaryVersion.objects.select_for_update()
        .filter(
            pk=boundary_id,
            scope_key=scope_key,
        )
        .first()
    )

    if boundary is None:
        raise NotFound("Boundary version was not found.")

    if boundary.geometry_digest != expected_digest:
        raise LocationConflict("Boundary digest does not match.")

    if boundary.approval_status != "draft":
        raise LocationConflict("This boundary already has a terminal decision.")

    now = timezone.now()

    boundary.approval_status = decision
    boundary.decided_by = actor
    boundary.decided_at = now

    if decision == "approved":
        boundary.approved_by = actor
        boundary.approved_at = now
        boundary.approval_evidence = evidence_reference
        action = "gis.boundary.approve"
    else:
        boundary.rejection_evidence = evidence_reference
        action = "gis.boundary.reject"

    boundary.save(
        update_fields=(
            "approval_status",
            "decided_by",
            "decided_at",
            "approved_by",
            "approved_at",
            "approval_evidence",
            "rejection_evidence",
        )
    )

    record_event(
        action=action,
        target=boundary,
        actor=actor,
        metadata={
            "scope_key": boundary.scope_key,
            "geometry_digest": boundary.geometry_digest,
        },
    )

    return boundary


@transaction.atomic
def select_boundary(
    *,
    actor: User,
    scope_key: str,
    boundary_id: UUID | None,
    expected_revision: UUID | None,
    operation_id: UUID,
    reason: str,
) -> BoundaryActivation:
    """Activate, deactivate or initialize a boundary selection."""

    actor = require_capability(
        actor=actor,
        capability="activate_boundaryselection",
    )

    scope_key = required_text(scope_key, field="scope_key")

    reason = required_text(
        reason,
        field="reason",
        max_length=2000,
    )

    for name, value in (
        ("boundary_id", boundary_id),
        ("expected_revision", expected_revision),
        ("operation_id", operation_id),
    ):
        if value is not None and not isinstance(value, UUID):
            raise ValidationError({name: "A UUID is required."})

    if operation_id is None:
        raise ValidationError({"operation_id": "An operation UUID is required."})

    digest = request_digest(
        {
            "actor": actor.pk,
            "scope_key": scope_key,
            "boundary_id": str(boundary_id) if boundary_id else None,
            "expected_revision": (str(expected_revision) if expected_revision else None),
            "operation_id": str(operation_id),
            "reason": reason,
        }
    )

    selection = BoundarySelection.objects.select_for_update().filter(scope_key=scope_key).first()

    existing = (
        BoundaryActivation.objects.select_related("selection")
        .filter(operation_id=operation_id)
        .first()
    )

    if existing is not None:
        if (
            existing.request_digest == digest
            and existing.actor_id == actor.pk
            and existing.selection.scope_key == scope_key
            and existing.new_boundary_id == boundary_id
            and existing.previous_revision == expected_revision
            and existing.reason == reason
        ):
            return existing

        raise LocationConflict("Operation ID was used for a different boundary transition.")

    if (selection.revision if selection is not None else None) != expected_revision:
        raise LocationConflict("Boundary selection changed. Reload before continuing.")

    previous_boundary_id = selection.active_boundary_id if selection is not None else None

    boundary_ids = {item for item in (previous_boundary_id, boundary_id) if item is not None}

    locked_boundaries = {
        boundary.pk: boundary
        for boundary in BoundaryVersion.objects.select_for_update()
        .filter(pk__in=boundary_ids)
        .order_by("pk")
    }

    if boundary_id is not None:
        boundary = locked_boundaries.get(boundary_id)

        if boundary is None or boundary.scope_key != scope_key:
            raise NotFound("Boundary version was not found.")

        if boundary.approval_status != "approved":
            raise ValidationError("Only approved boundaries may be activated.")

        if (
            boundary.algorithm_version != ALGORITHM_VERSION
            or boundary.metric_policy.get("adapter") != MEASUREMENT_METHOD
        ):
            raise ValidationError("Boundary measurement policy is unsupported.")

    new_revision = uuid4()

    try:
        with transaction.atomic():
            if selection is None:
                selection = BoundarySelection.objects.create(
                    scope_key=scope_key,
                    active_boundary_id=boundary_id,
                    revision=new_revision,
                    changed_by=actor,
                    changed_at=timezone.now(),
                )
            else:
                selection.active_boundary_id = boundary_id
                selection.revision = new_revision
                selection.changed_by = actor
                selection.changed_at = timezone.now()

                selection.save(
                    update_fields=(
                        "active_boundary",
                        "revision",
                        "changed_by",
                        "changed_at",
                    )
                )

            activation = BoundaryActivation.objects.create(
                selection=selection,
                previous_boundary_id=previous_boundary_id,
                new_boundary_id=boundary_id,
                previous_revision=expected_revision,
                new_revision=new_revision,
                operation_id=operation_id,
                actor=actor,
                reason=reason,
                request_digest=digest,
            )

            record_event(
                action="gis.boundary.activate",
                target=activation,
                actor=actor,
                metadata={
                    "operation_id": str(operation_id),
                    "scope_key": scope_key,
                    "selection_revision": str(new_revision),
                },
            )

    except IntegrityError as exc:
        if getattr(exc.__cause__, "sqlstate", None) != "23505":
            raise

        raise LocationConflict("Concurrent boundary transition. Reload before continuing.") from exc

    return activation
