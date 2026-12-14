"""Native PostGIS measurements for geographic uncertainty classification."""

import math

from django.contrib.gis.geos import MultiPolygon, Point, Polygon
from django.db import connections

from .classification import SpatialMeasurement, validate_metric

MEASUREMENT_METHOD = "postgis-geography-spheroid/1"


class MeasurementError(ValueError):
    """Raised when geometry cannot be measured safely."""


def validate_point(point: Point) -> None:
    if not isinstance(point, Point):
        raise MeasurementError("Location must be a Point.")

    if point.srid != 4326:
        raise MeasurementError("Location must use EPSG:4326.")

    if point.empty or point.hasz:
        raise MeasurementError("Location must be a nonempty 2D point.")

    longitude = point.x
    latitude = point.y

    if not math.isfinite(longitude) or not math.isfinite(latitude):
        raise MeasurementError("Location coordinates must be finite.")

    if not -180 <= longitude <= 180:
        raise MeasurementError("Longitude is outside the valid range.")

    if not -90 <= latitude <= 90:
        raise MeasurementError("Latitude is outside the valid range.")


def validate_boundary(boundary: Polygon | MultiPolygon) -> None:
    if not isinstance(boundary, (Polygon, MultiPolygon)):
        raise MeasurementError("Boundary must be a Polygon or MultiPolygon.")

    if boundary.srid != 4326:
        raise MeasurementError("Boundary must use EPSG:4326.")

    if boundary.empty or boundary.hasz:
        raise MeasurementError("Boundary must be nonempty and two-dimensional.")

    if not boundary.valid:
        raise MeasurementError("Boundary geometry is invalid.")

    polygons = [boundary] if isinstance(boundary, Polygon) else boundary

    for polygon in polygons:
        for ring in polygon:
            for longitude, latitude in ring.coords:
                if not math.isfinite(longitude) or not math.isfinite(latitude):
                    raise MeasurementError("Boundary coordinates must be finite.")

                if not -180 <= longitude <= 180:
                    raise MeasurementError("Invalid boundary longitude.")

                if not -90 <= latitude <= 90:
                    raise MeasurementError("Invalid boundary latitude.")

    west, south, east, north = boundary.extent

    # This adapter is intended for local barangay-scale geometry.
    # Reject unsupported geographic extents rather than silently
    # applying incompatible planar containment assumptions.
    if east - west > 1 or north - south > 1:
        raise MeasurementError("Boundary exceeds the supported local extent.")

    if south <= -89 or north >= 89:
        raise MeasurementError("Polar boundaries are not supported.")


def measure_location(
    *,
    point: Point,
    boundary: Polygon | MultiPolygon,
    using: str = "default",
) -> SpatialMeasurement:
    """Return strict containment and spheroidal boundary distance in metres.

    This function measures geometry only. It does not establish boundary
    approval, geographic authority, residency, or property verification.
    """

    validate_point(point)
    validate_boundary(boundary)

    connection = connections[using]

    if connection.settings_dict["ENGINE"] != ("django.contrib.gis.db.backends.postgis"):
        raise MeasurementError("Native PostGIS is required.")

    sql = """
        WITH inputs AS (
            SELECT
                public.ST_GeomFromEWKB(%s) AS location,
                public.ST_GeomFromEWKB(%s) AS boundary
        )
        SELECT
            public.ST_Contains(boundary, location),
            CASE
                WHEN public.ST_Intersects(
                    public.ST_Boundary(boundary),
                    location
                )
                THEN 0.0
                ELSE public.ST_Distance(
                    location::public.geography,
                    public.ST_Boundary(boundary)::public.geography,
                    TRUE
                )
            END
        FROM inputs
    """

    with connection.cursor() as cursor:
        cursor.execute(
            sql,
            [
                bytes(point.ewkb),
                bytes(boundary.ewkb),
            ],
        )

        result = cursor.fetchone()

    if result is None:
        raise MeasurementError("PostGIS returned no measurement.")

    center_inside, distance_m = result

    if type(center_inside) is not bool:
        raise MeasurementError("PostGIS returned invalid containment.")

    try:
        distance = validate_metric(
            distance_m,
            field="distance_to_boundary_m",
        )
    except ValueError as exc:
        raise MeasurementError("PostGIS returned invalid distance.") from exc

    return SpatialMeasurement(
        center_inside=center_inside,
        distance_to_boundary_m=distance,
    )
