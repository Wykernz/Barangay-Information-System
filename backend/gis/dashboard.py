"""Permission-gated GIS dashboard breakdowns from recorded registry labels."""

from django.db import connection, transaction
from django.db.models import Count
from django.utils import timezone
from rest_framework import serializers

from households.models import Family, Household, HousingUnit
from profiling.models import Resident

from .distribution import recorded_distribution


class RegistryBreakdownSerializer(serializers.Serializer):
    generated_at = serializers.DateTimeField()
    snapshot_consistent = serializers.BooleanField()
    property_types = serializers.DictField(child=serializers.IntegerField())
    property_puroks = serializers.DictField(child=serializers.IntegerField())
    household_puroks = serializers.DictField(child=serializers.IntegerField())
    family_puroks = serializers.DictField(child=serializers.IntegerField())
    resident_puroks = serializers.DictField(child=serializers.IntegerField())


def _counted(queryset, field: str) -> dict[str, int]:
    return recorded_distribution(
        queryset.values(field).annotate(total=Count("pk")).values_list(field, "total")
    )


def _registry_breakdown(snapshot_consistent: bool) -> dict:
    """Count recorded labels; these are staff-entered, not mapped polygons."""
    units = HousingUnit.objects.all()
    type_labels = dict(HousingUnit._meta.get_field("property_type").choices)
    property_types = recorded_distribution(
        (type_labels.get(value, "Not recorded"), count)
        for value, count in units.values("property_type")
        .annotate(total=Count("pk"))
        .values_list("property_type", "total")
    )
    return {
        "generated_at": timezone.now(),
        "snapshot_consistent": snapshot_consistent,
        "property_types": property_types,
        "property_puroks": _counted(units, "purok_sitio"),
        "household_puroks": _counted(Household.objects.filter(is_active=True), "purok_sitio"),
        "family_puroks": _counted(
            Family.objects.filter(is_active=True, household__is_active=True),
            "household__purok_sitio",
        ),
        "resident_puroks": _counted(Resident.objects.filter(is_archived=False), "purok"),
    }


def registry_breakdown() -> dict:
    """Use one PostgreSQL snapshot unless the caller owns a transaction already."""
    if connection.in_atomic_block:
        return _registry_breakdown(snapshot_consistent=False)
    with transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        return _registry_breakdown(snapshot_consistent=True)
