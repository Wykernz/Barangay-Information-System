"""Additive GIS schema source. Native generation/execution acceptance pending."""

import uuid
from pathlib import Path

from django.conf import settings
from django.contrib.gis.db import models as gis_models
from django.db import migrations, models
from django.db.migrations.exceptions import IrreversibleError
from django.db.models import F, Q


def nonblank(field: str) -> Q:
    return Q(**{f"{field}__regex": "\\S"})


def metric(field: str, *, nullable: bool = False) -> Q:
    finite = Q(**{f"{field}__isnull": False, f"{field}__gte": 0, f"{field}__lt": 10**20})
    return Q(**{f"{field}__isnull": True}) | finite if nullable else finite


def guard_reverse(apps, schema_editor):
    tables = (
        "gis_boundaryversion",
        "gis_boundaryselection",
        "gis_boundaryactivation",
        "gis_locationgeographicvalidation",
    )
    with schema_editor.connection.cursor() as cursor:
        # Held until the atomic migration completes, preventing a writer race.
        cursor.execute("LOCK TABLE " + ", ".join(tables) + " IN ACCESS EXCLUSIVE MODE")
        for table in tables:
            cursor.execute(f"SELECT EXISTS (SELECT 1 FROM {table})")
            if cursor.fetchone()[0]:
                raise IrreversibleError(
                    "Protected GIS history exists; disable features instead of reversing"
                )


class Migration(migrations.Migration):
    atomic = True
    dependencies = [
        ("gis", "0001_initial"),
        ("audit", "0001_initial"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]
    operations = [
        migrations.CreateModel(
            name="BoundaryVersion",
            fields=[
                ("id", models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)),
                ("scope_key", models.CharField(max_length=100)),
                ("version", models.CharField(max_length=100)),
                ("geometry", gis_models.MultiPolygonField(srid=4326, dim=2, spatial_index=True)),
                ("geometry_digest", models.CharField(max_length=64)),
                ("digest_algorithm", models.CharField(max_length=40)),
                ("source_reference", models.TextField()),
                ("provenance", models.JSONField()),
                (
                    "approval_status",
                    models.CharField(
                        max_length=10,
                        choices=[
                            ("draft", "Draft"),
                            ("approved", "Approved"),
                            ("rejected", "Rejected"),
                        ],
                        default="draft",
                    ),
                ),
                ("approval_evidence", models.TextField(null=True, blank=True)),
                ("rejection_evidence", models.TextField(null=True, blank=True)),
                (
                    "approved_by",
                    models.ForeignKey(
                        settings.AUTH_USER_MODEL,
                        null=True,
                        blank=True,
                        on_delete=models.PROTECT,
                        related_name="+",
                    ),
                ),
                ("approved_at", models.DateTimeField(null=True, blank=True)),
                (
                    "decided_by",
                    models.ForeignKey(
                        settings.AUTH_USER_MODEL,
                        null=True,
                        blank=True,
                        on_delete=models.PROTECT,
                        related_name="+",
                    ),
                ),
                ("decided_at", models.DateTimeField(null=True, blank=True)),
                ("algorithm_version", models.CharField(max_length=100)),
                ("metric_policy_version", models.CharField(max_length=100)),
                ("tolerance_policy_version", models.CharField(max_length=100)),
                ("metric_policy", models.JSONField()),
                ("tolerance_m", models.DecimalField(max_digits=40, decimal_places=20)),
                (
                    "created_by",
                    models.ForeignKey(
                        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+"
                    ),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={
                "default_permissions": ("view",),
                "permissions": [
                    ("register_boundaryversion", "Register a boundary version"),
                    ("approve_boundaryversion", "Approve a boundary version"),
                    ("reject_boundaryversion", "Reject a boundary version"),
                ],
                "indexes": [
                    models.Index(
                        fields=["scope_key", "approval_status", "-created_at"],
                        name="boundary_scope_status",
                    )
                ],
                "constraints": [
                    models.UniqueConstraint(
                        fields=["scope_key", "version"], name="boundary_scope_version"
                    ),
                    models.CheckConstraint(
                        condition=nonblank("scope_key")
                        & nonblank("version")
                        & nonblank("source_reference")
                        & nonblank("algorithm_version")
                        & nonblank("metric_policy_version")
                        & nonblank("tolerance_policy_version"),
                        name="boundary_identity_required",
                    ),
                    models.CheckConstraint(
                        condition=Q(
                            geometry_digest__regex="^[0-9a-f]{64}$",
                            digest_algorithm="sha256-ewkb-2d-v1",
                        ),
                        name="boundary_digest_format",
                    ),
                    models.CheckConstraint(
                        condition=metric("tolerance_m"), name="boundary_tolerance_finite"
                    ),
                    models.CheckConstraint(
                        condition=Q(
                            approval_status="draft",
                            approved_by__isnull=True,
                            approved_at__isnull=True,
                            decided_by__isnull=True,
                            decided_at__isnull=True,
                            approval_evidence__isnull=True,
                            rejection_evidence__isnull=True,
                        )
                        | Q(
                            approval_status="approved",
                            approved_by__isnull=False,
                            approved_at__isnull=False,
                            decided_by__isnull=False,
                            decided_at__isnull=False,
                            approval_evidence__isnull=False,
                            rejection_evidence__isnull=True,
                            approved_by=F("decided_by"),
                            approved_at=F("decided_at"),
                        )
                        & nonblank("approval_evidence")
                        | Q(
                            approval_status="rejected",
                            approved_by__isnull=True,
                            approved_at__isnull=True,
                            approval_evidence__isnull=True,
                            decided_by__isnull=False,
                            decided_at__isnull=False,
                            rejection_evidence__isnull=False,
                        )
                        & nonblank("rejection_evidence"),
                        name="boundary_approval_consistent",
                    ),
                ],
            },
        ),
        migrations.CreateModel(
            name="BoundarySelection",
            fields=[
                ("id", models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)),
                ("scope_key", models.CharField(max_length=100, unique=True)),
                (
                    "active_boundary",
                    models.ForeignKey(
                        "gis.BoundaryVersion",
                        null=True,
                        blank=True,
                        on_delete=models.PROTECT,
                        related_name="+",
                    ),
                ),
                ("revision", models.UUIDField(default=uuid.uuid4, editable=False)),
                (
                    "changed_by",
                    models.ForeignKey(
                        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+"
                    ),
                ),
                ("changed_at", models.DateTimeField()),
            ],
            options={
                "default_permissions": ("view",),
                "permissions": [
                    ("activate_boundaryselection", "Activate or deactivate an approved boundary")
                ],
                "constraints": [
                    models.CheckConstraint(
                        condition=nonblank("scope_key"), name="selection_scope_required"
                    )
                ],
            },
        ),
        migrations.CreateModel(
            name="BoundaryActivation",
            fields=[
                ("id", models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)),
                (
                    "selection",
                    models.ForeignKey(
                        "gis.BoundarySelection",
                        on_delete=models.PROTECT,
                        related_name="activations",
                    ),
                ),
                (
                    "previous_boundary",
                    models.ForeignKey(
                        "gis.BoundaryVersion",
                        null=True,
                        blank=True,
                        on_delete=models.PROTECT,
                        related_name="+",
                    ),
                ),
                (
                    "new_boundary",
                    models.ForeignKey(
                        "gis.BoundaryVersion",
                        null=True,
                        blank=True,
                        on_delete=models.PROTECT,
                        related_name="+",
                    ),
                ),
                ("previous_revision", models.UUIDField(null=True, blank=True)),
                ("new_revision", models.UUIDField()),
                ("operation_id", models.UUIDField(unique=True)),
                (
                    "actor",
                    models.ForeignKey(
                        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+"
                    ),
                ),
                ("occurred_at", models.DateTimeField(auto_now_add=True)),
                ("reason", models.TextField()),
                ("request_digest", models.CharField(max_length=64)),
            ],
            options={
                "default_permissions": ("view",),
                "indexes": [
                    models.Index(
                        fields=["selection", "-occurred_at", "-id"],
                        name="activation_selection_time",
                    )
                ],
                "constraints": [
                    models.UniqueConstraint(
                        fields=["selection", "new_revision"], name="activation_revision_unique"
                    ),
                    models.CheckConstraint(
                        condition=nonblank("reason") & Q(request_digest__regex="^[0-9a-f]{64}$"),
                        name="activation_identity_required",
                    ),
                    models.CheckConstraint(
                        condition=Q(previous_revision__isnull=True)
                        | ~Q(previous_revision=F("new_revision")),
                        name="activation_revision_changed",
                    ),
                ],
            },
        ),
        migrations.CreateModel(
            name="LocationGeographicValidation",
            fields=[
                ("id", models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)),
                ("operation_id", models.UUIDField(unique=True)),
                (
                    "location",
                    models.ForeignKey(
                        "gis.HousingLocation",
                        on_delete=models.PROTECT,
                        related_name="geographic_validations",
                    ),
                ),
                (
                    "selection",
                    models.ForeignKey(
                        "gis.BoundarySelection",
                        on_delete=models.PROTECT,
                        related_name="validations",
                    ),
                ),
                ("selection_revision", models.UUIDField()),
                (
                    "boundary_version",
                    models.ForeignKey(
                        "gis.BoundaryVersion",
                        null=True,
                        blank=True,
                        on_delete=models.PROTECT,
                        related_name="validations",
                    ),
                ),
                ("classification", models.CharField(max_length=10)),
                ("reason", models.CharField(max_length=40)),
                (
                    "accuracy_m",
                    models.DecimalField(max_digits=40, decimal_places=20, null=True, blank=True),
                ),
                ("accuracy_state", models.CharField(max_length=10)),
                ("center_inside", models.BooleanField(null=True, blank=True)),
                (
                    "distance_to_boundary_m",
                    models.DecimalField(max_digits=40, decimal_places=20, null=True, blank=True),
                ),
                ("measurement_state", models.CharField(max_length=10)),
                ("input_issue", models.JSONField()),
                ("algorithm_version", models.CharField(max_length=100)),
                ("metric_policy_version", models.CharField(max_length=100)),
                ("tolerance_policy_version", models.CharField(max_length=100)),
                ("tolerance_m", models.DecimalField(max_digits=40, decimal_places=20)),
                ("metric_evidence", models.JSONField()),
                ("request_digest", models.CharField(max_length=64)),
                (
                    "actor",
                    models.ForeignKey(
                        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+"
                    ),
                ),
                ("occurred_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={
                "default_permissions": ("view",),
                "permissions": [("revalidate_location", "Create geographic validation evidence")],
                "indexes": [
                    models.Index(
                        fields=["location", "-occurred_at", "-id"], name="validation_location_time"
                    ),
                    models.Index(
                        fields=["selection", "selection_revision"], name="validation_selection_rev"
                    ),
                    models.Index(
                        fields=[
                            "boundary_version",
                            "algorithm_version",
                            "metric_policy_version",
                            "tolerance_policy_version",
                        ],
                        name="validation_boundary_policy",
                    ),
                ],
                "constraints": [
                    models.CheckConstraint(
                        condition=metric("accuracy_m", nullable=True)
                        & metric("distance_to_boundary_m", nullable=True)
                        & metric("tolerance_m"),
                        name="validation_metrics_finite",
                    ),
                    models.CheckConstraint(
                        condition=Q(accuracy_state="valid", accuracy_m__isnull=False)
                        | Q(accuracy_state__in=["missing", "invalid"], accuracy_m__isnull=True),
                        name="validation_accuracy_state",
                    ),
                    models.CheckConstraint(
                        condition=Q(
                            measurement_state="valid",
                            center_inside__isnull=False,
                            distance_to_boundary_m__isnull=False,
                        )
                        | Q(
                            measurement_state__in=["missing", "invalid"],
                            center_inside__isnull=True,
                            distance_to_boundary_m__isnull=True,
                        ),
                        name="validation_measurement_state",
                    ),
                    models.CheckConstraint(
                        condition=Q(classification="INSIDE", reason="INTERIOR_CLEARANCE")
                        | Q(classification="OUTSIDE", reason="EXTERIOR_CLEARANCE")
                        | Q(
                            classification="UNCERTAIN",
                            reason__in=[
                                "ON_BOUNDARY",
                                "TOUCHES_OR_CROSSES_BOUNDARY",
                                "WITHIN_TOLERANCE",
                            ],
                        )
                        | Q(
                            classification="UNKNOWN",
                            reason__in=[
                                "MISSING_BOUNDARY",
                                "UNAPPROVED_BOUNDARY",
                                "MISSING_ACCURACY",
                                "INVALID_ACCURACY",
                                "INVALID_MEASUREMENT",
                            ],
                        ),
                        name="validation_reason_consistent",
                    ),
                    models.CheckConstraint(
                        condition=Q(
                            boundary_version__isnull=True,
                            classification="UNKNOWN",
                            reason="MISSING_BOUNDARY",
                        )
                        | Q(boundary_version__isnull=False) & ~Q(reason="MISSING_BOUNDARY"),
                        name="validation_boundary_required",
                    ),
                    models.CheckConstraint(
                        condition=Q(classification="UNKNOWN")
                        | Q(accuracy_state="valid", measurement_state="valid"),
                        name="validation_claim_inputs",
                    ),
                    models.CheckConstraint(
                        condition=nonblank("algorithm_version")
                        & nonblank("metric_policy_version")
                        & nonblank("tolerance_policy_version")
                        & Q(request_digest__regex="^[0-9a-f]{64}$"),
                        name="validation_identity_required",
                    ),
                ],
            },
        ),
        migrations.RunSQL(
            sql=Path(__file__).with_suffix(".sql").read_text(encoding="utf-8"),
            reverse_sql=Path(__file__).with_suffix(".reverse.sql").read_text(encoding="utf-8"),
        ),
        # Last forward operation = first reverse operation, before any guard is removed.
        migrations.RunPython(migrations.RunPython.noop, reverse_code=guard_reverse),
    ]
