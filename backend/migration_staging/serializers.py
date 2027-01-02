from rest_framework import serializers

from .models import DataQualityIssue, ImportBatch, StagingRecord


class DataQualityIssueSerializer(serializers.ModelSerializer):
    reviewer_username = serializers.CharField(
        source="reviewer.username", read_only=True, default=None
    )

    class Meta:
        model = DataQualityIssue
        fields = (
            "id",
            "rule_code",
            "severity",
            "message",
            "status",
            "reviewer",
            "reviewer_username",
            "resolved_at",
            "created_at",
        )
        read_only_fields = fields


class StagingRecordSerializer(serializers.ModelSerializer):
    issues = DataQualityIssueSerializer(many=True, read_only=True)
    reviewer_username = serializers.CharField(
        source="reviewer.username", read_only=True, default=None
    )
    promoted_resident_reference = serializers.CharField(
        source="promoted_resident.reference", read_only=True, default=None
    )

    class Meta:
        model = StagingRecord
        fields = (
            "id",
            "row_number",
            "source_row_key",
            "normalized_payload",
            "validation_status",
            "validation_errors",
            "duplicate_candidates",
            "reconciliation_status",
            "reviewer",
            "reviewer_username",
            "reviewed_at",
            "review_note",
            "promoted_resident",
            "promoted_resident_reference",
            "issues",
        )
        read_only_fields = fields


class ImportBatchListSerializer(serializers.ModelSerializer):
    created_by_username = serializers.CharField(
        source="created_by.username", read_only=True, default=None
    )
    promoted_by_username = serializers.CharField(
        source="promoted_by.username", read_only=True, default=None
    )
    pending_review_count = serializers.SerializerMethodField()

    class Meta:
        model = ImportBatch
        fields = (
            "id",
            "reference",
            "source_label",
            "target_domain",
            "source_checksum",
            "schema_version",
            "status",
            "total_rows",
            "valid_rows",
            "invalid_rows",
            "promoted_rows",
            "pending_review_count",
            "created_by",
            "created_by_username",
            "created_at",
            "promoted_by",
            "promoted_by_username",
            "promoted_at",
        )
        read_only_fields = fields

    def get_pending_review_count(self, obj: ImportBatch) -> int:
        return obj.records.filter(reconciliation_status="PENDING").count()


class ImportBatchDetailSerializer(ImportBatchListSerializer):
    records = StagingRecordSerializer(many=True, read_only=True)

    class Meta(ImportBatchListSerializer.Meta):
        fields = (*ImportBatchListSerializer.Meta.fields, "records")
        read_only_fields = fields


class StageBatchInputSerializer(serializers.Serializer):
    source_label = serializers.CharField(max_length=200)
    schema_version = serializers.CharField(max_length=40, required=False, default="v1")
    rows = serializers.ListField(
        child=serializers.DictField(),
        min_length=1,
        max_length=500,
    )


class ReviewRecordInputSerializer(serializers.Serializer):
    decision = serializers.ChoiceField(choices=("APPROVED_NEW", "SKIPPED_DUPLICATE", "REJECTED"))
    note = serializers.CharField(max_length=1000, required=False, allow_blank=True, default="")


class PromoteBatchResponseSerializer(serializers.Serializer):
    batch = ImportBatchDetailSerializer()
    promoted_rows = serializers.IntegerField()
    already_promoted = serializers.BooleanField()
