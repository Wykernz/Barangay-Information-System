"""Geographic validation and revision freshness services."""

from uuid import UUID

from django.contrib.gis.gdal import GDAL_VERSION
from django.contrib.gis.geos import geos_version
from django.db import IntegrityError, connection, transaction
from rest_framework.exceptions import NotFound, ValidationError

from audit.services import record_event
from households.models import HousingUnit

from .boundary_services import (
    request_digest,
    require_capability,
    storage_metric,
)
from .classification import (
    ALGORITHM_VERSION,
    classify_location,
    validate_accuracy,
)
from .measurements import (
    MEASUREMENT_METHOD,
    MeasurementError,
    measure_location,
)
from .models import (
    BoundarySelection,
    BoundaryVersion,
    HousingLocation,
    LocationGeographicValidation,
)
from .services import LocationConflict


def native_versions():
    """Collect actual runtime version evidence."""

    with connection.cursor() as cursor:
        cursor.execute("SELECT public.PostGIS_Full_Version()")
        postgis = cursor.fetchone()[0]

    geos = geos_version()

    if isinstance(geos, bytes):
        geos = geos.decode("utf-8")

    return {
        "postgis_version": str(postgis),
        "geos_version": str(geos),
        "gdal_version": ".".join(map(str, GDAL_VERSION)),
    }


def replay_operation(operation_id, digest):
    existing = LocationGeographicValidation.objects.filter(operation_id=operation_id).first()

    if existing is None:
        return None

    if existing.request_digest != digest:
        raise LocationConflict("Operation ID was used for a different validation.")

    return existing


@transaction.atomic
def validate_housing_location(
    *,
    actor,
    scope_key: str,
    housing_unit_id: UUID,
    expected_location_id: UUID,
    expected_selection_revision: UUID,
    operation_id: UUID,
):
    """Create immutable evidence for the current location revision."""

    actor = require_capability(
        actor=actor,
        capability="revalidate_location",
    )

    if not isinstance(scope_key, str) or not scope_key.strip():
        raise ValidationError("A boundary scope is required.")

    for field, value in (
        ("housing_unit_id", housing_unit_id),
        ("expected_location_id", expected_location_id),
        ("expected_selection_revision", expected_selection_revision),
        ("operation_id", operation_id),
    ):
        if not isinstance(value, UUID):
            raise ValidationError({field: "A UUID is required."})

    digest = request_digest(
        {
            "actor": str(actor.pk),
            "scope_key": scope_key,
            "housing_unit_id": str(housing_unit_id),
            "location_id": str(expected_location_id),
            "selection_revision": str(expected_selection_revision),
            "operation_id": str(operation_id),
        }
    )

    selection = BoundarySelection.objects.select_for_update().filter(scope_key=scope_key).first()

    existing = replay_operation(operation_id, digest)

    if existing is not None:
        return existing

    if selection is None:
        raise NotFound("Boundary selection is not configured.")

    if selection.revision != expected_selection_revision:
        raise LocationConflict("Boundary selection changed. Reload before validating.")

    boundary = None

    if selection.active_boundary_id is not None:
        boundary = BoundaryVersion.objects.select_for_update().get(pk=selection.active_boundary_id)

    unit = HousingUnit.objects.select_for_update().filter(pk=housing_unit_id).first()

    if unit is None:
        raise NotFound("Housing unit was not found.")

    locations = list(
        HousingLocation.objects.select_for_update()
        .filter(
            housing_unit=unit,
            superseded_by__isnull=True,
        )
        .order_by("pk")[:2]
    )

    if len(locations) != 1:
        raise LocationConflict("Housing unit must have exactly one current location.")

    location = locations[0]

    if location.pk != expected_location_id:
        raise LocationConflict("Location changed. Reload before validating.")

    if boundary is None:
        raise ValidationError(
            {
                "classification": "UNKNOWN",
                "reason": "MISSING_BOUNDARY",
                "detail": ("No approved boundary is active. The saved location remains available."),
            }
        )

    if boundary.approval_status != "approved" or boundary.scope_key != scope_key:
        raise ValidationError("The selected boundary is not approved for this scope.")

    if (
        boundary.algorithm_version != ALGORITHM_VERSION
        or boundary.metric_policy.get("adapter") != MEASUREMENT_METHOD
    ):
        raise ValidationError("The selected validation policy is unsupported.")

    accuracy = None
    accuracy_state = "missing"
    measurement = None
    measurement_state = "missing"
    input_issue = {
        "accuracy": "missing",
        "measurement": "missing",
    }

    if location.accuracy_m is not None:
        try:
            accuracy = validate_accuracy(location.accuracy_m)
            accuracy_state = "valid"
            input_issue.pop("accuracy", None)
        except ValueError:
            accuracy_state = "invalid"
            if not location.accuracy_m.is_finite():
                input_issue["accuracy"] = "nonfinite"
            elif location.accuracy_m < 0:
                input_issue["accuracy"] = "negative"
            else:
                input_issue["accuracy"] = "type"

    if accuracy_state == "valid":
        try:
            measurement = measure_location(
                point=location.point,
                boundary=boundary.geometry,
            )

            distance = storage_metric(
                measurement.distance_to_boundary_m,
                field="distance_to_boundary_m",
            )

            measurement_state = "valid"
            input_issue.pop("measurement", None)

        except (MeasurementError, ValidationError):
            measurement = None
            measurement_state = "invalid"
            input_issue["measurement"] = "type"

    classification = classify_location(
        boundary_available=True,
        boundary_approved=True,
        accuracy_m=location.accuracy_m,
        measurement=measurement,
        tolerance_m=boundary.tolerance_m,
    )

    evidence = LocationGeographicValidation(
        operation_id=operation_id,
        location=location,
        selection=selection,
        selection_revision=selection.revision,
        boundary_version=boundary,
        classification=classification.classification.value,
        reason=classification.reason.value,
        accuracy_m=accuracy,
        accuracy_state=accuracy_state,
        center_inside=(measurement.center_inside if measurement is not None else None),
        distance_to_boundary_m=(distance if measurement is not None else None),
        measurement_state=measurement_state,
        input_issue=input_issue,
        algorithm_version=ALGORITHM_VERSION,
        metric_policy_version=boundary.metric_policy_version,
        tolerance_policy_version=boundary.tolerance_policy_version,
        tolerance_m=boundary.tolerance_m,
        metric_evidence={
            **native_versions(),
            "geometry_digest": boundary.geometry_digest,
            "adapter_version": MEASUREMENT_METHOD,
            "metric_policy_version": boundary.metric_policy_version,
        },
        request_digest=digest,
        actor=actor,
    )

    evidence.clean()

    try:
        with transaction.atomic():
            evidence.save(force_insert=True)

            record_event(
                action="gis.location.validate",
                target=evidence,
                actor=actor,
                metadata={
                    "operation_id": str(operation_id),
                    "location_id": str(location.pk),
                    "selection_revision": str(selection.revision),
                    "classification": evidence.classification,
                    "reason": evidence.reason,
                },
            )

    except IntegrityError as exc:
        if getattr(exc.__cause__, "sqlstate", None) != "23505":
            raise

        existing = replay_operation(operation_id, digest)

        if existing is not None:
            return existing

        raise LocationConflict("Concurrent validation operation.") from exc

    return evidence


def validation_stale_reasons(
    *,
    evidence: LocationGeographicValidation,
    current_location: HousingLocation,
    selection: BoundarySelection,
) -> tuple[str, ...]:
    """Compare historical evidence with current authoritative inputs."""

    reasons = []

    if evidence.location_id != current_location.pk:
        reasons.append("LOCATION_REVISION_CHANGED")

    if current_location.superseded_by_id is not None:
        reasons.append("LOCATION_SUPERSEDED")

    if evidence.selection_id != selection.pk:
        reasons.append("BOUNDARY_SELECTION_CHANGED")

    if evidence.selection_revision != selection.revision:
        reasons.append("SELECTION_REVISION_CHANGED")

    if evidence.boundary_version_id != selection.active_boundary_id:
        reasons.append("BOUNDARY_VERSION_CHANGED")

    if evidence.algorithm_version != ALGORITHM_VERSION:
        reasons.append("ALGORITHM_VERSION_CHANGED")

    boundary = selection.active_boundary

    if boundary is not None:
        if evidence.metric_policy_version != boundary.metric_policy_version:
            reasons.append("METRIC_POLICY_CHANGED")

        if evidence.tolerance_policy_version != boundary.tolerance_policy_version:
            reasons.append("TOLERANCE_POLICY_CHANGED")

        if evidence.tolerance_m != boundary.tolerance_m:
            reasons.append("TOLERANCE_CHANGED")

        if evidence.metric_evidence.get("geometry_digest") != boundary.geometry_digest:
            reasons.append("GEOMETRY_DIGEST_CHANGED")

        if boundary.approval_status != "approved":
            reasons.append("BOUNDARY_NOT_APPROVED")

    return tuple(reasons)
