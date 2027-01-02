from rest_framework import serializers

from .models import (
    ENROLLMENT_STATUS_CHOICES,
    AssistanceProgram,
    ProgramEnrollment,
    ProgramEnrollmentHistory,
)


class AssistanceProgramSerializer(serializers.ModelSerializer):
    class Meta:
        model = AssistanceProgram
        fields = (
            "id",
            "code",
            "name",
            "sponsoring_agency",
            "description",
            "is_active",
            "created_at",
            "created_by",
        )
        read_only_fields = ("id", "created_at", "created_by")


class ProgramEnrollmentHistorySerializer(serializers.ModelSerializer):
    created_by_username = serializers.CharField(
        source="created_by.username", read_only=True, default=None
    )

    class Meta:
        model = ProgramEnrollmentHistory
        fields = (
            "id",
            "previous_status",
            "new_status",
            "reason",
            "created_by",
            "created_by_username",
            "created_at",
        )
        read_only_fields = fields


class ProgramEnrollmentSerializer(serializers.ModelSerializer):
    program_code = serializers.CharField(source="program.code", read_only=True)
    program_name = serializers.CharField(source="program.name", read_only=True)
    household_reference = serializers.CharField(source="household.reference", read_only=True)
    household_label = serializers.CharField(source="household.label", read_only=True)
    primary_resident_reference = serializers.CharField(
        source="primary_resident.reference", read_only=True, default=None
    )
    created_by_username = serializers.CharField(
        source="created_by.username", read_only=True, default=None
    )

    class Meta:
        model = ProgramEnrollment
        fields = (
            "id",
            "reference",
            "program",
            "program_code",
            "program_name",
            "household",
            "household_reference",
            "household_label",
            "primary_resident",
            "primary_resident_reference",
            "external_beneficiary_id",
            "status",
            "effective_from",
            "effective_to",
            "verification_source",
            "notes",
            "created_by",
            "created_by_username",
            "created_at",
        )
        read_only_fields = (
            "id",
            "reference",
            "program_code",
            "program_name",
            "household_reference",
            "household_label",
            "primary_resident_reference",
            "status",
            "created_by",
            "created_by_username",
            "created_at",
        )


class TransitionEnrollmentInputSerializer(serializers.Serializer):
    new_status = serializers.ChoiceField(choices=ENROLLMENT_STATUS_CHOICES)
    reason = serializers.CharField(max_length=1000, required=False, allow_blank=True, default="")
    effective_to = serializers.DateField(required=False, allow_null=True, default=None)
