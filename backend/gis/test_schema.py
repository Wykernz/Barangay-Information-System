"""The public schema must describe the actual GeoJSON response, not a string."""

import pytest
from django.conf import settings
from drf_spectacular.generators import SchemaGenerator

pytestmark = [
    pytest.mark.django_db,
    pytest.mark.skipif(not settings.GIS_ENABLED, reason="Requires native GIS routes"),
]


def test_location_geometry_schema_is_a_point_object():
    schema = SchemaGenerator().get_schema(public=True)
    geometry = schema["components"]["schemas"]["HousingLocation"]["properties"]["geometry"]
    assert geometry["type"] == "object"
    assert geometry["required"] == ["type", "coordinates"]
    assert geometry["properties"]["type"]["enum"] == ["Point"]
    assert geometry["properties"]["coordinates"]["items"]["type"] == "number"
    assert geometry["properties"]["coordinates"]["minItems"] == 2
    assert geometry["properties"]["coordinates"]["maxItems"] == 2
