"""Pure WGS84 point validation for the direct GIS API boundary."""

from math import isfinite


def valid_wgs84_point(longitude: float, latitude: float) -> bool:
    """Accept finite longitude/latitude in EPSG:4326's valid numeric range."""
    return (
        isfinite(longitude)
        and isfinite(latitude)
        and -180 <= longitude <= 180
        and -90 <= latitude <= 90
    )
