"""Synthetic retry identity checks without native GIS or a test database."""

from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

from gis.operation import same_location_operation


def test_same_location_retry_requires_original_actor_parent_and_payload():
    unit_id = uuid4()
    actor_id = 7
    previous_id = uuid4()
    point = SimpleNamespace(x=2.5, y=1.25)
    existing = SimpleNamespace(
        housing_unit_id=unit_id,
        created_by_id=actor_id,
        point=point,
        source="Synthetic field capture",
        collection_method="Staff map selection",
        source_crs="EPSG:4326",
        accuracy_m=Decimal("3.50"),
    )
    attrs = {
        "point": SimpleNamespace(x=2.5, y=1.25),
        "source": existing.source,
        "collection_method": existing.collection_method,
        "source_crs": existing.source_crs,
        "accuracy_m": Decimal("3.50"),
    }
    request = {
        "existing": existing,
        "previous_id": previous_id,
        "housing_unit_id": unit_id,
        "actor_id": actor_id,
        "expected_location": previous_id,
        "attributes": attrs,
    }
    assert same_location_operation(**request)
    assert not same_location_operation(**{**request, "actor_id": 8})
    assert not same_location_operation(**{**request, "housing_unit_id": uuid4()})
    assert not same_location_operation(**{**request, "expected_location": None})
    assert not same_location_operation(
        **{**request, "attributes": {**attrs, "point": SimpleNamespace(x=2.6, y=1.25)}}
    )
    assert not same_location_operation(**{**request, "attributes": {**attrs, "source": "Changed"}})
