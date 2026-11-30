"""Property and current-location coverage from one database statement."""

from django.db import connection
from rest_framework import serializers

from households.models import HousingUnit

from .models import HousingLocation


class PropertyLocationSummarySerializer(serializers.Serializer):
    total = serializers.IntegerField()
    active = serializers.IntegerField()
    unmapped = serializers.IntegerField()
    mapped = serializers.IntegerField()
    verified = serializers.IntegerField()
    pending = serializers.IntegerField()
    rejected = serializers.IntegerField()
    review = serializers.IntegerField()
    mapping_percent = serializers.IntegerField(allow_null=True)


def property_location_summary() -> dict[str, int | None]:
    """Count housing units once; ambiguous current revisions require review."""
    unit_table = connection.ops.quote_name(HousingUnit._meta.db_table)
    location_table = connection.ops.quote_name(HousingLocation._meta.db_table)
    sql = f"""
        WITH current_locations AS (
            SELECT housing_unit_id,
                   COUNT(*) AS revision_count,
                   COUNT(*) FILTER (WHERE verification_status = %s) AS verified_count,
                   COUNT(*) FILTER (WHERE verification_status = %s) AS pending_count,
                   COUNT(*) FILTER (WHERE verification_status = %s) AS rejected_count
            FROM {location_table}
            WHERE superseded_by_id IS NULL
            GROUP BY housing_unit_id
        )
        SELECT COUNT(u.id) AS total,
               COUNT(u.id) FILTER (WHERE u.is_active) AS active,
               COUNT(u.id) FILTER (WHERE COALESCE(c.revision_count, 0) = 0) AS unmapped,
               COUNT(u.id) FILTER (
                   WHERE c.revision_count = 1
                     AND (c.verified_count = 1 OR c.pending_count = 1)
               ) AS mapped,
               COUNT(u.id) FILTER (WHERE c.revision_count = 1 AND c.verified_count = 1)
                   AS verified,
               COUNT(u.id) FILTER (WHERE c.revision_count = 1 AND c.pending_count = 1)
                   AS pending,
               COUNT(u.id) FILTER (WHERE c.revision_count = 1 AND c.rejected_count = 1)
                   AS rejected,
               COUNT(u.id) FILTER (
                   WHERE c.revision_count > 1
                      OR (c.revision_count = 1
                          AND c.verified_count = 0
                          AND c.pending_count = 0
                          AND c.rejected_count = 0)
               ) AS review
        FROM {unit_table} u
        LEFT JOIN current_locations c ON c.housing_unit_id = u.id
    """
    with connection.cursor() as cursor:
        cursor.execute(sql, ["verified", "unverified", "rejected"])
        values = cursor.fetchone()
    keys = ("total", "active", "unmapped", "mapped", "verified", "pending", "rejected", "review")
    counts = dict(zip(keys, values, strict=True))
    counts["mapping_percent"] = (
        (200 * counts["mapped"] + counts["total"]) // (2 * counts["total"])
        if counts["total"]
        else None
    )
    return counts
