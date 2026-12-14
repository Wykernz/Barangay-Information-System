"""Native measurement and uncertainty integration tests."""

from decimal import Decimal

import pytest
from django.conf import settings

pytestmark = pytest.mark.skipif(
    not settings.GIS_ENABLED,
    reason="Requires native PostGIS",
)


@pytest.fixture
def boundary():
    from django.contrib.gis.geos import Polygon

    return Polygon(
        (
            (124.590, 12.070),
            (124.594, 12.070),
            (124.594, 12.074),
            (124.590, 12.074),
            (124.590, 12.070),
        ),
        srid=4326,
    )


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("longitude", "latitude", "expected_inside"),
    [
        (124.592, 12.072, True),
        (124.596, 12.072, False),
        (124.590, 12.072, False),
    ],
)
def test_strict_containment(
    boundary,
    longitude,
    latitude,
    expected_inside,
):
    from django.contrib.gis.geos import Point

    from .measurements import measure_location

    result = measure_location(
        point=Point(longitude, latitude, srid=4326),
        boundary=boundary,
    )

    assert result.center_inside is expected_inside
    assert result.distance_to_boundary_m >= 0


@pytest.mark.django_db
def test_boundary_point_has_zero_distance(boundary):
    from django.contrib.gis.geos import Point

    from .measurements import measure_location

    result = measure_location(
        point=Point(124.590, 12.072, srid=4326),
        boundary=boundary,
    )

    assert result.center_inside is False
    assert result.distance_to_boundary_m == 0


@pytest.mark.django_db
def test_distance_is_measured_in_metres(boundary):
    from django.contrib.gis.geos import Point

    from .measurements import measure_location

    result = measure_location(
        point=Point(124.592, 12.072, srid=4326),
        boundary=boundary,
    )

    assert Decimal("200") < result.distance_to_boundary_m < Decimal("230")


@pytest.mark.django_db
def test_polygon_hole_is_exterior():
    from django.contrib.gis.geos import Point, Polygon

    from .measurements import measure_location

    boundary = Polygon(
        (
            (124.590, 12.070),
            (124.598, 12.070),
            (124.598, 12.078),
            (124.590, 12.078),
            (124.590, 12.070),
        ),
        (
            (124.592, 12.072),
            (124.594, 12.072),
            (124.594, 12.074),
            (124.592, 12.074),
            (124.592, 12.072),
        ),
        srid=4326,
    )

    result = measure_location(
        point=Point(124.593, 12.073, srid=4326),
        boundary=boundary,
    )

    assert result.center_inside is False
    assert Decimal("100") < result.distance_to_boundary_m < Decimal("120")


@pytest.mark.django_db
def test_multipolygon_component_is_included(boundary):
    from django.contrib.gis.geos import MultiPolygon, Point, Polygon

    from .measurements import measure_location

    second = Polygon(
        (
            (124.600, 12.080),
            (124.604, 12.080),
            (124.604, 12.084),
            (124.600, 12.084),
            (124.600, 12.080),
        ),
        srid=4326,
    )

    combined = MultiPolygon(boundary, second, srid=4326)

    result = measure_location(
        point=Point(124.602, 12.082, srid=4326),
        boundary=combined,
    )

    assert result.center_inside is True
    assert result.distance_to_boundary_m > 0


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("longitude", "latitude", "accuracy", "approved", "expected"),
    [
        (124.592, 12.072, 10, True, "INSIDE"),
        (124.596, 12.072, 10, True, "OUTSIDE"),
        (124.590, 12.072, 10, True, "UNCERTAIN"),
        (124.5901, 12.072, 30, True, "UNCERTAIN"),
        (124.592, 12.072, None, True, "UNKNOWN"),
        (124.592, 12.072, 10, False, "UNKNOWN"),
    ],
)
def test_measurement_classification_integration(
    boundary,
    longitude,
    latitude,
    accuracy,
    approved,
    expected,
):
    from django.contrib.gis.geos import Point

    from .classification import classify_location
    from .measurements import measure_location

    measurement = measure_location(
        point=Point(longitude, latitude, srid=4326),
        boundary=boundary,
    )

    result = classify_location(
        boundary_available=True,
        boundary_approved=approved,
        accuracy_m=accuracy,
        measurement=measurement,
        tolerance_m=Decimal("1"),
    )

    assert result.classification.value == expected


@pytest.mark.parametrize(
    ("longitude", "latitude", "srid"),
    [
        (181, 12, 4326),
        (124, 91, 4326),
        (124, 12, 3857),
        (124, 12, None),
    ],
)
def test_invalid_location_is_rejected(longitude, latitude, srid):
    from django.contrib.gis.geos import Point

    from .measurements import MeasurementError, validate_point

    with pytest.raises(MeasurementError):
        validate_point(Point(longitude, latitude, srid=srid))


def test_invalid_boundary_is_rejected():
    from django.contrib.gis.geos import Polygon

    from .measurements import MeasurementError, validate_boundary

    boundary = Polygon(
        (
            (124.590, 12.070),
            (124.594, 12.074),
            (124.590, 12.074),
            (124.594, 12.070),
            (124.590, 12.070),
        ),
        srid=4326,
    )

    with pytest.raises(MeasurementError):
        validate_boundary(boundary)


def test_wrong_boundary_crs_is_rejected(boundary):
    from .measurements import MeasurementError, validate_boundary

    boundary.srid = 3857

    with pytest.raises(MeasurementError):
        validate_boundary(boundary)


def test_unsupported_boundary_extent_is_rejected():
    from django.contrib.gis.geos import Polygon

    from .measurements import MeasurementError, validate_boundary

    boundary = Polygon(
        (
            (120, 10),
            (125, 10),
            (125, 15),
            (120, 15),
            (120, 10),
        ),
        srid=4326,
    )

    with pytest.raises(MeasurementError):
        validate_boundary(boundary)
