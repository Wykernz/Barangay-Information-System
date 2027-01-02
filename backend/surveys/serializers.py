from rest_framework import serializers

from .models import HouseholdSurveyObservation


class HouseholdSurveyObservationSerializer(serializers.ModelSerializer):
    household_reference = serializers.CharField(source="household.reference", read_only=True)
    household_label = serializers.CharField(source="household.label", read_only=True)
    housing_unit_reference = serializers.CharField(
        source="housing_unit.reference", read_only=True, default=None
    )
    form_definition_name = serializers.CharField(
        source="form_definition.name", read_only=True, default=None
    )
    created_by_username = serializers.CharField(
        source="created_by.username", read_only=True, default=None
    )
    verified_by_username = serializers.CharField(
        source="verified_by.username", read_only=True, default=None
    )

    class Meta:
        model = HouseholdSurveyObservation
        fields = (
            "id",
            "reference",
            "household",
            "household_reference",
            "household_label",
            "housing_unit",
            "housing_unit_reference",
            "form_definition",
            "form_definition_name",
            "observed_on",
            "source_method",
            "water_source",
            "sanitation_type",
            "electricity_access",
            "waste_management",
            "responses",
            "notes",
            "verification_status",
            "verified_by",
            "verified_by_username",
            "verified_at",
            "verification_note",
            "created_by",
            "created_by_username",
            "created_at",
        )
        read_only_fields = (
            "id",
            "reference",
            "household_reference",
            "household_label",
            "housing_unit_reference",
            "form_definition_name",
            "verification_status",
            "verified_by",
            "verified_by_username",
            "verified_at",
            "verification_note",
            "created_by",
            "created_by_username",
            "created_at",
        )


class VerifySurveyObservationInputSerializer(serializers.Serializer):
    verification_status = serializers.ChoiceField(choices=("VERIFIED", "NEEDS_REVIEW"))
    note = serializers.CharField(max_length=1000, required=False, allow_blank=True, default="")
