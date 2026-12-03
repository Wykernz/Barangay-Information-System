"""Synthetic numeric boundary tests without PostGIS or house records."""

import math

import pytest

from gis.coordinates import valid_wgs84_point


@pytest.mark.parametrize(
    ("longitude", "latitude"),
    [(0, 0), (-180, -90), (180, 90), (2.5, 1.25)],
)
def test_valid_wgs84_limits(longitude, latitude):
    assert valid_wgs84_point(longitude, latitude)


@pytest.mark.parametrize(
    ("longitude", "latitude"),
    [
        (math.nan, 0),
        (0, math.nan),
        (math.inf, 0),
        (0, -math.inf),
        (180.001, 0),
        (0, -90.001),
    ],
)
def test_nonfinite_or_out_of_range_wgs84_values_are_rejected(longitude, latitude):
    assert not valid_wgs84_point(longitude, latitude)
