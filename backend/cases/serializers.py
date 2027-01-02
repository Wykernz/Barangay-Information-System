from rest_framework import serializers

from accounts.models import User
from profiling.models import Resident

from .models import CaseActivity, CaseAttachment, CaseCategory, ComplaintCase


class CaseCategorySerializer(serializers.ModelSerializer):
    class Meta:
        model = CaseCategory
        fields = ("id", "name", "description", "is_active", "created_at", "updated_at")
        read_only_fields = ("id", "created_at", "updated_at")


class CaseActivitySerializer(serializers.ModelSerializer):
    actor_username = serializers.CharField(source="actor.username", read_only=True, default=None)

    class Meta:
        model = CaseActivity
        fields = (
            "id",
            "case",
            "activity_type",
            "previous_status",
            "new_status",
            "note",
            "actor",
            "actor_username",
            "created_at",
        )
        read_only_fields = fields


class CaseAttachmentSerializer(serializers.ModelSerializer):
    class Meta:
        model = CaseAttachment
        fields = (
            "id",
            "case",
            "original_filename",
            "content_type",
            "size_bytes",
            "description",
            "created_at",
        )
        read_only_fields = fields


class CaseAttachmentUploadSerializer(serializers.Serializer):
    file = serializers.FileField()
    description = serializers.CharField(
        max_length=300, required=False, allow_blank=True, default=""
    )


class ComplaintCaseSerializer(serializers.ModelSerializer):
    category_name = serializers.CharField(source="category.name", read_only=True)
    assigned_officer_username = serializers.CharField(
        source="assigned_officer.username", read_only=True, default=None
    )

    class Meta:
        model = ComplaintCase
        fields = (
            "id",
            "reference",
            "category",
            "category_name",
            "title",
            "incident_date",
            "incident_location",
            "summary",
            "complainant_resident",
            "complainant_name",
            "respondent_resident",
            "respondent_name",
            "assigned_officer",
            "assigned_officer_username",
            "status",
            "disposition_note",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id",
            "reference",
            "category_name",
            "assigned_officer",
            "assigned_officer_username",
            "status",
            "disposition_note",
            "created_at",
            "updated_at",
        )


class ComplaintCaseCreateSerializer(serializers.Serializer):
    category = serializers.PrimaryKeyRelatedField(
        queryset=CaseCategory.objects.filter(is_active=True)
    )
    title = serializers.CharField(max_length=200)
    incident_date = serializers.DateField(required=False, allow_null=True)
    incident_location = serializers.CharField(max_length=300, required=False, allow_blank=True)
    summary = serializers.CharField()
    complainant_resident = serializers.PrimaryKeyRelatedField(
        queryset=Resident.objects.filter(is_archived=False), required=False, allow_null=True
    )
    complainant_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    respondent_resident = serializers.PrimaryKeyRelatedField(
        queryset=Resident.objects.filter(is_archived=False), required=False, allow_null=True
    )
    respondent_name = serializers.CharField(max_length=150, required=False, allow_blank=True)

    def validate(self, attrs):
        if (
            attrs.get("complainant_resident") is None
            and not attrs.get("complainant_name", "").strip()
        ):
            raise serializers.ValidationError(
                {"complainant_name": "Select a complainant resident or enter a complainant name."}
            )
        return attrs


class CaseAssignSerializer(serializers.Serializer):
    officer = serializers.PrimaryKeyRelatedField(queryset=User.objects.filter(is_active=True))
    note = serializers.CharField(max_length=1000, required=False, allow_blank=True, default="")


class CaseNoteSerializer(serializers.Serializer):
    note = serializers.CharField(max_length=2000)


class CaseTransitionSerializer(serializers.Serializer):
    note = serializers.CharField(max_length=2000, required=False, allow_blank=True, default="")
