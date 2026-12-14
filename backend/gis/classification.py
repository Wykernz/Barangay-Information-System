"""Pure uncertainty decisions; no geometry, database or native GIS imports."""

from dataclasses import dataclass
from decimal import Decimal
from enum import StrEnum
from fractions import Fraction

ALGORITHM_VERSION = "geographic-uncertainty/1"
Metric = int | float | Decimal


class Classification(StrEnum):
    INSIDE = "INSIDE"
    OUTSIDE = "OUTSIDE"
    UNCERTAIN = "UNCERTAIN"
    UNKNOWN = "UNKNOWN"


class Reason(StrEnum):
    MISSING_BOUNDARY = "MISSING_BOUNDARY"
    UNAPPROVED_BOUNDARY = "UNAPPROVED_BOUNDARY"
    MISSING_ACCURACY = "MISSING_ACCURACY"
    INVALID_ACCURACY = "INVALID_ACCURACY"
    INVALID_MEASUREMENT = "INVALID_MEASUREMENT"
    ON_BOUNDARY = "ON_BOUNDARY"
    TOUCHES_OR_CROSSES_BOUNDARY = "TOUCHES_OR_CROSSES_BOUNDARY"
    WITHIN_TOLERANCE = "WITHIN_TOLERANCE"
    INTERIOR_CLEARANCE = "INTERIOR_CLEARANCE"
    EXTERIOR_CLEARANCE = "EXTERIOR_CLEARANCE"


@dataclass(frozen=True)
class SpatialMeasurement:
    """Trusted adapter output: strict interior containment and complete-ring distance.

    Distance must be finite, nonnegative metres, including every hole/component.
    False containment includes exterior and boundary; distance zero identifies
    the latter. This object does not establish approval or validate geometry.
    """

    center_inside: bool
    distance_to_boundary_m: Metric


@dataclass(frozen=True)
class ClassificationResult:
    classification: Classification
    reason: Reason
    tolerance_m: Decimal
    algorithm_version: str = ALGORITHM_VERSION


def validate_metric(value: Metric, *, field: str) -> Decimal:
    """Reject invalid new input; do not coerce strings or booleans into metres."""
    if isinstance(value, bool) or not isinstance(value, (int, float, Decimal)):
        raise ValueError(f"{field} must be a finite nonnegative metric number")
    normalized = Decimal(str(value))
    if not normalized.is_finite() or normalized < 0:
        raise ValueError(f"{field} must be finite and nonnegative")
    return normalized


def validate_accuracy(accuracy_m: Metric | None) -> Decimal | None:
    """Validate estimated GPS uncertainty; None is missing, zero is valid."""
    return None if accuracy_m is None else validate_metric(accuracy_m, field="accuracy_m")


def classify_location(
    *,
    boundary_available: bool,
    boundary_approved: bool,
    accuracy_m: Metric | None,
    measurement: SpatialMeasurement | None,
    tolerance_m: Metric,
) -> ClassificationResult:
    """Decide from supplied measurements, without calculating spatial facts.

    Tolerance is mandatory: no authoritative production value is implied. It
    expands UNCERTAIN to distance <= radius + tolerance, never INSIDE/OUTSIDE.
    Exact decimal-to-rational comparisons avoid rounding that could narrow that
    band. Float inputs use their decimal string representation. GPS accuracy is
    an estimated uncertainty radius, not a guaranteed physical error bound.

    Invalid legacy accuracy/measurement returns UNKNOWN; new capture must call
    validate_accuracy to reject invalid input. Reason precedence is boundary
    availability, approval, accuracy, measurement, then geometric decision.
    Invalid tolerance is a caller configuration error and always raises.
    """
    tolerance = validate_metric(tolerance_m, field="tolerance_m")

    def result(status: Classification, reason: Reason) -> ClassificationResult:
        return ClassificationResult(status, reason, tolerance)

    if boundary_available is not True:
        return result(Classification.UNKNOWN, Reason.MISSING_BOUNDARY)
    if boundary_approved is not True:
        return result(Classification.UNKNOWN, Reason.UNAPPROVED_BOUNDARY)
    if accuracy_m is None:
        return result(Classification.UNKNOWN, Reason.MISSING_ACCURACY)
    try:
        radius = validate_accuracy(accuracy_m)
    except ValueError:
        return result(Classification.UNKNOWN, Reason.INVALID_ACCURACY)
    if (
        not isinstance(measurement, SpatialMeasurement)
        or type(measurement.center_inside) is not bool
    ):
        return result(Classification.UNKNOWN, Reason.INVALID_MEASUREMENT)
    try:
        distance = validate_metric(measurement.distance_to_boundary_m, field="distance_m")
    except ValueError:
        return result(Classification.UNKNOWN, Reason.INVALID_MEASUREMENT)
    if distance == 0:
        return result(Classification.UNCERTAIN, Reason.ON_BOUNDARY)
    if distance <= radius:
        return result(Classification.UNCERTAIN, Reason.TOUCHES_OR_CROSSES_BOUNDARY)
    if Fraction(distance) <= Fraction(radius) + Fraction(tolerance):
        return result(Classification.UNCERTAIN, Reason.WITHIN_TOLERANCE)
    if measurement.center_inside:
        return result(Classification.INSIDE, Reason.INTERIOR_CLEARANCE)
    return result(Classification.OUTSIDE, Reason.EXTERIOR_CLEARANCE)
