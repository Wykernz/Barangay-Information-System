"""Synthetic supplied measurements only; no geometry or native GIS acceptance."""

import os
import subprocess
import sys
from decimal import Decimal
from pathlib import Path

import pytest

from gis.classification import (
    ALGORITHM_VERSION,
    Classification,
    Reason,
    SpatialMeasurement,
    classify_location,
    validate_accuracy,
)


def classify(**overrides):
    arguments = dict(
        boundary_available=True,
        boundary_approved=True,
        accuracy_m=2,
        measurement=SpatialMeasurement(True, 10),
        tolerance_m=0,
    )
    return classify_location(**(arguments | overrides))


@pytest.mark.parametrize(
    ("inside", "distance", "radius", "status", "reason"),
    [
        (True, 10, 2, Classification.INSIDE, Reason.INTERIOR_CLEARANCE),
        (False, 10, 2, Classification.OUTSIDE, Reason.EXTERIOR_CLEARANCE),
        (True, 1, 2, Classification.UNCERTAIN, Reason.TOUCHES_OR_CROSSES_BOUNDARY),
        (False, 1, 2, Classification.UNCERTAIN, Reason.TOUCHES_OR_CROSSES_BOUNDARY),
        (True, 2, 2, Classification.UNCERTAIN, Reason.TOUCHES_OR_CROSSES_BOUNDARY),
        (False, 2, 2, Classification.UNCERTAIN, Reason.TOUCHES_OR_CROSSES_BOUNDARY),
        (False, 0, 0, Classification.UNCERTAIN, Reason.ON_BOUNDARY),
        (True, 0, 0, Classification.UNCERTAIN, Reason.ON_BOUNDARY),
        (True, 0, 2, Classification.UNCERTAIN, Reason.ON_BOUNDARY),
        (True, 1, 0, Classification.INSIDE, Reason.INTERIOR_CLEARANCE),
        (False, 1, 0, Classification.OUTSIDE, Reason.EXTERIOR_CLEARANCE),
    ],
)
def test_classification_and_reason(inside, distance, radius, status, reason):
    result = classify(accuracy_m=radius, measurement=SpatialMeasurement(inside, distance))
    assert (result.classification, result.reason) == (status, reason)


@pytest.mark.parametrize(
    "value",
    [
        -1,
        float("nan"),
        float("inf"),
        -float("inf"),
        Decimal("NaN"),
        Decimal("sNaN"),
        Decimal("Infinity"),
        True,
        "2",
        object(),
    ],
)
def test_invalid_accuracy_rejected_at_input_and_unknown_for_legacy(value):
    with pytest.raises(ValueError, match="accuracy_m"):
        validate_accuracy(value)
    result = classify(accuracy_m=value)
    assert (result.classification, result.reason) == (
        Classification.UNKNOWN,
        Reason.INVALID_ACCURACY,
    )


@pytest.mark.parametrize("value", [0, 0.0, Decimal("0"), 2, 0.25, Decimal("2.50"), None])
def test_valid_accuracy(value):
    assert validate_accuracy(value) == (None if value is None else Decimal(str(value)))


@pytest.mark.parametrize(
    ("overrides", "reason"),
    [
        ({"boundary_available": False}, Reason.MISSING_BOUNDARY),
        ({"boundary_available": None}, Reason.MISSING_BOUNDARY),
        ({"boundary_approved": False}, Reason.UNAPPROVED_BOUNDARY),
        ({"boundary_approved": "approved"}, Reason.UNAPPROVED_BOUNDARY),
        ({"accuracy_m": None}, Reason.MISSING_ACCURACY),
        ({"measurement": None}, Reason.INVALID_MEASUREMENT),
        ({"measurement": SpatialMeasurement(None, 10)}, Reason.INVALID_MEASUREMENT),
        ({"measurement": SpatialMeasurement(1, 10)}, Reason.INVALID_MEASUREMENT),
    ],
)
def test_missing_or_untrusted_information(overrides, reason):
    result = classify(**overrides)
    assert (result.classification, result.reason) == (Classification.UNKNOWN, reason)


@pytest.mark.parametrize(
    "distance", [-1, float("nan"), float("inf"), -float("inf"), Decimal("sNaN"), None, True, "1"]
)
def test_invalid_metric_measurements_never_produce_claims(distance):
    result = classify(measurement=SpatialMeasurement(True, distance))
    assert (result.classification, result.reason) == (
        Classification.UNKNOWN,
        Reason.INVALID_MEASUREMENT,
    )


@pytest.mark.parametrize("inside", [True, False])
@pytest.mark.parametrize(
    ("distance", "tolerance", "uncertain"),
    [
        ("2.01", "0.01", True),
        ("2.009", "0.01", True),
        ("2.011", "0.01", False),
        ("2.00000000000000000000000000001", "0", False),
    ],
)
def test_explicit_tolerance_only_expands_uncertain_band(inside, distance, tolerance, uncertain):
    result = classify(
        measurement=SpatialMeasurement(inside, Decimal(distance)),
        tolerance_m=Decimal(tolerance),
    )
    if uncertain:
        assert result.classification == Classification.UNCERTAIN
        assert result.reason == Reason.WITHIN_TOLERANCE
    else:
        assert result.classification == (
            Classification.INSIDE if inside else Classification.OUTSIDE
        )
    assert result.tolerance_m == Decimal(tolerance)


@pytest.mark.parametrize("tolerance", [-1, float("nan"), float("inf"), None, True])
def test_invalid_tolerance_is_configuration_error_even_without_boundary(tolerance):
    with pytest.raises(ValueError, match="tolerance_m"):
        classify(boundary_available=False, tolerance_m=tolerance)


def test_tolerance_is_required():
    with pytest.raises(TypeError, match="tolerance_m"):
        classify_location(
            boundary_available=True,
            boundary_approved=True,
            accuracy_m=0,
            measurement=SpatialMeasurement(True, 1),
        )


def test_reason_precedence_and_algorithm_contract():
    cases = [
        (
            {"boundary_available": False, "boundary_approved": False, "accuracy_m": -1},
            Reason.MISSING_BOUNDARY,
        ),
        ({"boundary_approved": False, "accuracy_m": -1}, Reason.UNAPPROVED_BOUNDARY),
        ({"accuracy_m": None, "measurement": None}, Reason.MISSING_ACCURACY),
        ({"accuracy_m": -1, "measurement": None}, Reason.INVALID_ACCURACY),
        ({}, Reason.INTERIOR_CLEARANCE),
    ]
    assert ALGORITHM_VERSION == "geographic-uncertainty/1"
    for overrides, reason in cases:
        result = classify(**overrides)
        assert result.reason == reason
        assert result.algorithm_version == ALGORITHM_VERSION


def test_import_and_execution_without_django_or_native_gis():
    # Fresh interpreter blocks imports rather than relying on pytest's module cache.
    code = """
import sys
class BlockNative:
    def find_spec(self, fullname, path=None, target=None):
        if fullname.split('.')[0] in {'django', 'osgeo', 'psycopg', 'shapely'}:
            raise AssertionError('Forbidden dependency: ' + fullname)
sys.meta_path.insert(0, BlockNative())
from gis.classification import classify_location, SpatialMeasurement
result = classify_location(boundary_available=True, boundary_approved=True,
    accuracy_m=0, measurement=SpatialMeasurement(True, 1), tolerance_m=0)
assert result.classification == 'INSIDE'
"""
    root = Path(__file__).resolve().parents[2]
    completed = subprocess.run(
        [sys.executable, str(root / "scripts/embedded_runner.py"), "-c", code],
        env={**os.environ, "DJANGO_ENABLE_GIS": "false"},
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert completed.returncode == 0, completed.stderr
