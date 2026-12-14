from django.contrib.gis.geos import Point
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from .coordinates import valid_wgs84_point
from .models import HousingLocation
from .services import record_housing_location


class HousingLocationSerializer(serializers.ModelSerializer):
    coordinates = serializers.ListField(
        child=serializers.FloatField(), min_length=2, max_length=2, write_only=True
    )
    geometry = serializers.SerializerMethodField()
    expected_location = serializers.UUIDField(allow_null=True, write_only=True)
    operation_id = serializers.UUIDField(required=False, write_only=True)

    class Meta:
        model = HousingLocation
        fields = (
            "id",
            "housing_unit",
            "geometry",
            "coordinates",
            "expected_location",
            "operation_id",
            "source",
            "collection_method",
            "source_crs",
            "accuracy_m",
            "verification_status",
            "verified_at",
            "verified_by",
            "superseded_by",
            "created_at",
        )
        read_only_fields = (
            "id",
            "geometry",
            "verification_status",
            "verified_at",
            "verified_by",
            "superseded_by",
            "created_at",
        )

    @extend_schema_field(
        {
            "type": "object",
            "required": ["type", "coordinates"],
            "properties": {
                "type": {"type": "string", "enum": ["Point"]},
                "coordinates": {
                    "type": "array",
                    "items": {"type": "number", "format": "double"},
                    "minItems": 2,
                    "maxItems": 2,
                },
            },
        }
    )
    def get_geometry(self, obj: HousingLocation) -> dict[str, object]:
        return {"type": "Point", "coordinates": [obj.point.x, obj.point.y]}

    def validate_coordinates(self, value):
        longitude, latitude = value
        if not valid_wgs84_point(longitude, latitude):
            raise serializers.ValidationError(
                "Coordinates must be finite, valid longitude and latitude."
            )
        return value

    def validate_source_crs(self, value):
        if value.upper() not in ("EPSG:4326", "4326", "WGS84"):
            raise serializers.ValidationError(
                "The initial API accepts normalized EPSG:4326 coordinates only; "
                "transform other source CRS values in the reviewed GIS staging workflow."
            )
        return value

    def create(self, validated_data):
        longitude, latitude = validated_data.pop("coordinates")
        operation_id = validated_data.pop("operation_id", None)
        return record_housing_location(
            created_by=self.context["request"].user,
            revision_id=operation_id,
            point=Point(longitude, latitude, srid=4326),
            **validated_data,
        )
