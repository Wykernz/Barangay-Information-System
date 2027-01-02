import secrets

from django.conf import settings
from django.db import models

from common.models import RecordedByModel


def generate_batch_reference() -> str:
    return f"IMP-{secrets.token_hex(5).upper()}"


BATCH_STATUS_CHOICES = (
    ("STAGED", "Staged"),
    ("PROMOTED", "Promoted"),
    ("REJECTED", "Rejected"),
)

VALIDATION_STATUS_CHOICES = (
    ("VALID", "Valid"),
    ("INVALID", "Invalid"),
)

RECONCILIATION_STATUS_CHOICES = (
    ("PENDING", "Pending review"),
    ("APPROVED_NEW", "Approved as new"),
    ("SKIPPED_DUPLICATE", "Skipped duplicate"),
    ("REJECTED", "Rejected"),
    ("PROMOTED", "Promoted"),
)

ISSUE_SEVERITY_CHOICES = (
    ("ERROR", "Error"),
    ("WARNING", "Warning"),
)

ISSUE_STATUS_CHOICES = (
    ("OPEN", "Open"),
    ("RESOLVED", "Resolved"),
    ("DISMISSED", "Dismissed"),
)


class ImportBatch(RecordedByModel):
    reference = models.CharField(
        max_length=20,
        unique=True,
        default=generate_batch_reference,
        editable=False,
    )
    source_label = models.CharField(max_length=200)
    target_domain = models.CharField(
        max_length=30,
        choices=(("RESIDENTS", "Residents"),),
        default="RESIDENTS",
    )
    source_checksum = models.CharField(max_length=64)
    schema_version = models.CharField(max_length=40, default="v1")
    status = models.CharField(
        max_length=20,
        choices=BATCH_STATUS_CHOICES,
        default="STAGED",
    )
    total_rows = models.PositiveIntegerField(default=0)
    valid_rows = models.PositiveIntegerField(default=0)
    invalid_rows = models.PositiveIntegerField(default=0)
    promoted_rows = models.PositiveIntegerField(default=0)
    promoted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
    )
    promoted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at", "-id")


class StagingRecord(RecordedByModel):
    batch = models.ForeignKey(
        ImportBatch,
        on_delete=models.PROTECT,
        related_name="records",
    )
    row_number = models.PositiveIntegerField()
    source_row_key = models.CharField(max_length=120)
    raw_payload = models.JSONField(default=dict)
    normalized_payload = models.JSONField(default=dict)
    validation_status = models.CharField(
        max_length=20,
        choices=VALIDATION_STATUS_CHOICES,
    )
    validation_errors = models.JSONField(default=list)
    duplicate_candidates = models.JSONField(default=list)
    reconciliation_status = models.CharField(
        max_length=24,
        choices=RECONCILIATION_STATUS_CHOICES,
        default="PENDING",
    )
    reviewer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)
    review_note = models.TextField(blank=True, default="", max_length=1000)
    promoted_resident = models.ForeignKey(
        "profiling.Resident",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="staging_sources",
    )

    class Meta:
        ordering = ("row_number", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("batch", "row_number"),
                name="staging_batch_row_number_unique",
            ),
            models.UniqueConstraint(
                fields=("batch", "source_row_key"),
                name="staging_batch_source_key_unique",
            ),
        ]


class DataQualityIssue(RecordedByModel):
    staging_record = models.ForeignKey(
        StagingRecord,
        on_delete=models.PROTECT,
        related_name="issues",
    )
    rule_code = models.CharField(max_length=64)
    severity = models.CharField(max_length=16, choices=ISSUE_SEVERITY_CHOICES)
    message = models.CharField(max_length=300)
    status = models.CharField(
        max_length=16,
        choices=ISSUE_STATUS_CHOICES,
        default="OPEN",
    )
    reviewer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
    )
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("created_at", "id")
