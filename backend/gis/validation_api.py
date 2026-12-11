"""Protected transport contracts for authoritative geographic validation."""

import os

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.db import transaction
from django.db.models import Q
from django.utils.cache import add_never_cache_headers

from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

from households.models import HousingUnit

from .boundary_services import require_capability
from .classification import ALGORITHM_VERSION
from .measurements import MEASUREMENT_METHOD
from .models import (
    BoundarySelection,
    BoundaryVersion,
    HousingLocation,
    LocationGeographicValidation,
)
from .services import LocationConflict
from .validation_services import (
    validate_housing_location,
    validation_stale_reasons,
)


READ_PERMISSIONS = (
    "gis.view_housinglocation",
    "households.view_housingunit",
    "gis.view_locationgeographicvalidation",
    "gis.view_boundaryselection",
    "gis.view_boundaryversion",
)

RESTRICTED_GROUPS = (
    "Healthcare Administrators",
    "Health Workers",
)

ALLOWED_METHODS = (
    "GET",
    "HEAD",
    "OPTIONS",
    "POST",
)


def configured_scope():
    """Return the explicitly configured single-barangay scope."""

    value = os.environ.get(
        "BIMS_GIS_VALIDATION_SCOPE",
        "",
    ).strip()

    if not value:
        return None

    max_length = BoundarySelection._meta.get_field(
        "scope_key"
    ).max_length

    if max_length and len(value) > max_length:
        return None

    return value


def explicitly_authorized_user(user):
    """Resolve active users without implicit superuser privileges."""

    if not user.is_authenticated or not user.is_active:
        return None

    if user.pk is None:
        return None

    current_user = (
        get_user_model()
        .objects
        .filter(
            pk=user.pk,
            is_active=True,
        )
        .first()
    )

    if current_user is None:
        return None

    if current_user.groups.filter(
        name__in=RESTRICTED_GROUPS
    ).exists():
        return None

    return current_user


def has_explicit_read_permissions(user):
    """Require directly assigned or group-assigned permissions."""

    assigned_permissions = (
        Permission.objects
        .filter(
            Q(user=user)
            | Q(group__user=user)
        )
        .values_list(
            "content_type__app_label",
            "codename",
        )
        .distinct()
    )

    granted = {
        f"{app_label}.{codename}"
        for app_label, codename in assigned_permissions
    }

    return set(READ_PERMISSIONS).issubset(granted)


class GeographicValidationPermission(BasePermission):
    """Require explicit authorization independently of capture rights."""

    def has_permission(self, request, view):
        if request.method not in ALLOWED_METHODS:
            return False

        user = explicitly_authorized_user(request.user)

        if user is None:
            return False

        if not has_explicit_read_permissions(user):
            return False

        if request.method == "POST":
            require_capability(
                actor=user,
                capability="revalidate_location",
            )

        return True


class GeographicValidationRequestSerializer(
    serializers.Serializer
):
    expected_selection_revision = serializers.UUIDField()
    operation_id = serializers.UUIDField()

    def to_internal_value(self, data):
        if hasattr(data, "keys"):
            unexpected = set(data.keys()) - set(self.fields)

            if unexpected:
                raise serializers.ValidationError(
                    {
                        field: "Unsupported request field."
                        for field in sorted(unexpected)
                    }
                )

        return super().to_internal_value(data)


class GeographicEvidenceSerializer(
    serializers.ModelSerializer
):
    location_id = serializers.UUIDField(
        read_only=True,
    )

    boundary_version_id = serializers.UUIDField(
        read_only=True,
        allow_null=True,
    )

    class Meta:
        model = LocationGeographicValidation

        fields = (
            "id",
            "operation_id",
            "location_id",
            "selection_revision",
            "boundary_version_id",
            "classification",
            "reason",
            "accuracy_m",
            "accuracy_state",
            "measurement_state",
            "distance_to_boundary_m",
            "algorithm_version",
            "metric_policy_version",
            "tolerance_policy_version",
            "tolerance_m",
        )

        read_only_fields = fields


class GeographicValidationResponseSerializer(
    serializers.Serializer
):
    available = serializers.BooleanField()

    availability_reason = serializers.CharField(
        allow_null=True,
    )

    freshness = serializers.ChoiceField(
        choices=(
            "NOT_VALIDATED",
            "CURRENT",
            "STALE",
            "UNAVAILABLE",
        )
    )

    authoritative = serializers.BooleanField()

    location_id = serializers.UUIDField()

    current_location_id = serializers.UUIDField(
        allow_null=True,
    )

    selection_revision = serializers.UUIDField(
        allow_null=True,
    )

    stale_reasons = serializers.ListField(
        child=serializers.CharField()
    )

    evidence = GeographicEvidenceSerializer(
        allow_null=True,
    )


def boundary_availability(selection, scope):
    """Never substitute an indicative boundary or default policy."""

    if selection is None:
        return "MISSING_SELECTION"

    boundary = selection.active_boundary

    if boundary is None:
        return "MISSING_BOUNDARY"

    if (
        boundary.approval_status != "approved"
        or boundary.scope_key != scope
    ):
        return "BOUNDARY_NOT_APPROVED"

    if (
        boundary.algorithm_version != ALGORITHM_VERSION
        or not isinstance(boundary.metric_policy, dict)
        or boundary.metric_policy.get("adapter")
        != MEASUREMENT_METHOD
        or not boundary.metric_policy_version
    ):
        return "UNSUPPORTED_POLICY"

    tolerance = boundary.tolerance_m

    if (
        tolerance is None
        or not boundary.tolerance_policy_version
    ):
        return "MISSING_TOLERANCE_POLICY"

    if not tolerance.is_finite() or tolerance < 0:
        return "INVALID_TOLERANCE_POLICY"

    return None


@transaction.atomic
def geographic_validation_snapshot(
    *,
    location,
    scope,
    operation_evidence=None,
):
    """Read evidence against locked authoritative inputs."""

    selection = None
    reason = None

    if scope is None:
        reason = "SCOPE_NOT_CONFIGURED"

    else:
        selection = (
            BoundarySelection.objects
            .select_for_update()
            .filter(scope_key=scope)
            .first()
        )

        if (
            selection is not None
            and selection.active_boundary_id is not None
        ):
            boundary = (
                BoundaryVersion.objects
                .select_for_update()
                .get(pk=selection.active_boundary_id)
            )

            selection.active_boundary = boundary

        reason = boundary_availability(
            selection,
            scope,
        )

    unit = (
        HousingUnit.objects
        .select_for_update()
        .get(pk=location.housing_unit_id)
    )

    current_locations = list(
        HousingLocation.objects
        .select_for_update()
        .filter(
            housing_unit=unit,
            superseded_by__isnull=True,
        )
        .order_by("pk")[:2]
    )

    current = (
        current_locations[0]
        if len(current_locations) == 1
        else None
    )

    if not unit.is_active:
        reason = "INACTIVE_HOUSING_UNIT"

    elif current is None:
        reason = "CURRENT_LOCATION_UNAVAILABLE"

    elif current.pk != location.pk:
        reason = "LOCATION_SUPERSEDED"

    evidence = operation_evidence

    if evidence is None and selection is not None:
        evidence = (
            LocationGeographicValidation.objects
            .filter(
                location_id=location.pk,
                selection_id=selection.pk,
            )
            .order_by(
                "-occurred_at",
                "-pk",
            )
            .first()
        )

    stale_reasons = []

    if (
        evidence is not None
        and selection is not None
        and current is not None
    ):
        stale_reasons = list(
            validation_stale_reasons(
                evidence=evidence,
                current_location=current,
                selection=selection,
            )
        )

    if reason is not None:
        freshness = "UNAVAILABLE"

    elif evidence is None:
        freshness = "NOT_VALIDATED"

    elif stale_reasons:
        freshness = "STALE"

    else:
        freshness = "CURRENT"

    authoritative = (
        freshness == "CURRENT"
        and evidence is not None
        and evidence.classification in (
            "INSIDE",
            "OUTSIDE",
            "UNCERTAIN",
        )
    )

    return {
        "available": reason is None,
        "availability_reason": reason,
        "freshness": freshness,
        "authoritative": authoritative,
        "location_id": location.pk,
        "current_location_id": (
            current.pk
            if current is not None
            else None
        ),
        "selection_revision": (
            selection.revision
            if selection is not None
            else None
        ),
        "stale_reasons": stale_reasons,
        "evidence": evidence,
    }


def protected_response(snapshot, status=200):
    """Prevent caching of geographic validation responses."""

    response = Response(
        GeographicValidationResponseSerializer(
            snapshot
        ).data,
        status=status,
    )

    add_never_cache_headers(response)

    return response


def geographic_validation_response(
    *,
    request,
    location,
):
    """Handle an authorized read or explicit validation request."""

    permission = GeographicValidationPermission()

    if not permission.has_permission(request, None):
        raise PermissionDenied(
            "Geographic validation permission required."
        )

    scope = configured_scope()

    if request.method in ("GET", "HEAD"):
        snapshot = geographic_validation_snapshot(
            location=location,
            scope=scope,
        )

        return protected_response(snapshot)

    serializer = GeographicValidationRequestSerializer(
        data=request.data,
    )

    serializer.is_valid(raise_exception=True)

    if scope is None:
        snapshot = geographic_validation_snapshot(
            location=location,
            scope=None,
        )

        return protected_response(
            snapshot,
            status=503,
        )

    with transaction.atomic():
        evidence = validate_housing_location(
            actor=request.user,
            scope_key=scope,
            housing_unit_id=location.housing_unit_id,
            expected_location_id=location.pk,
            **serializer.validated_data,
        )

        snapshot = geographic_validation_snapshot(
            location=location,
            scope=scope,
            operation_evidence=evidence,
        )

        if (
            snapshot["availability_reason"]
            == "INACTIVE_HOUSING_UNIT"
        ):
            raise LocationConflict(
                "Inactive housing units cannot be validated."
            )

        return protected_response(snapshot)