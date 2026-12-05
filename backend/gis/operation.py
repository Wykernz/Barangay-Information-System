"""Compare a retried housing-location command with the revision it created."""

from decimal import Decimal
from typing import Any, Mapping
from uuid import UUID


def same_location_operation(
    *,
    existing: Any,
    previous_id: UUID | None,
    housing_unit_id: UUID,
    actor_id: int | None,
    expected_location: UUID | None,
    attributes: Mapping[str, Any],
) -> bool:
    point = attributes.get("point")
    if point is None:
        return False
    accuracy = attributes.get("accuracy_m")
    stored_accuracy = existing.accuracy_m
    return (
        existing.housing_unit_id == housing_unit_id
        and existing.created_by_id == actor_id
        and previous_id == expected_location
        and existing.point.x == point.x
        and existing.point.y == point.y
        and existing.source == attributes.get("source")
        and existing.collection_method == attributes.get("collection_method")
        and existing.source_crs == attributes.get("source_crs")
        and stored_accuracy == (Decimal(str(accuracy)) if accuracy is not None else None)
    )
