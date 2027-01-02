import os
import secrets
import uuid

from django.conf import settings
from django.core.files.storage import FileSystemStorage
from django.db import models
from django.db.models import Q

from common.models import RecordedByModel, TimeStampedUUIDModel

CASE_STATUS_CHOICES = (
    ("REGISTERED", "Registered"),
    ("ASSIGNED", "Assigned"),
    ("IN_REVIEW", "In review"),
    ("RESOLVED", "Resolved"),
    ("WITHDRAWN", "Withdrawn"),
    ("REFERRED", "Referred"),
    ("CLOSED", "Closed"),
)

ACTIVITY_TYPE_CHOICES = (
    ("REGISTERED", "Registered"),
    ("ASSIGNED", "Assigned"),
    ("NOTE", "Activity note"),
    ("STATUS_CHANGE", "Status change"),
    ("ATTACHMENT_ADDED", "Attachment added"),
)

ALLOWED_ATTACHMENT_EXTENSIONS = frozenset((".pdf", ".png", ".jpg", ".jpeg", ".txt"))
MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024


def generate_case_reference() -> str:
    return f"CAS-{secrets.token_hex(5).upper()}"


def private_case_storage() -> FileSystemStorage:
    return FileSystemStorage(location=settings.PRIVATE_MEDIA_ROOT)


def case_attachment_upload_to(instance, filename: str) -> str:
    ext = os.path.splitext(filename)[1].lower()
    if ext not in ALLOWED_ATTACHMENT_EXTENSIONS:
        ext = ".bin"
    return f"cases/{instance.case_id}/{uuid.uuid4().hex}{ext}"


class CaseCategory(RecordedByModel):
    name = models.CharField(max_length=150, unique=True)
    description = models.CharField(max_length=500, blank=True, default="")
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name", "id")

    def __str__(self) -> str:
        return self.name


class ComplaintCase(RecordedByModel):
    reference = models.CharField(
        max_length=20, unique=True, default=generate_case_reference, editable=False
    )
    category = models.ForeignKey(CaseCategory, on_delete=models.PROTECT, related_name="cases")
    title = models.CharField(max_length=200)
    incident_date = models.DateField(null=True, blank=True)
    incident_location = models.CharField(max_length=300, blank=True, default="")
    summary = models.TextField()
    complainant_resident = models.ForeignKey(
        "profiling.Resident",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="cases_as_complainant",
    )
    complainant_name = models.CharField(max_length=150, blank=True, default="")
    respondent_resident = models.ForeignKey(
        "profiling.Resident",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="cases_as_respondent",
    )
    respondent_name = models.CharField(max_length=150, blank=True, default="")
    assigned_officer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="assigned_cases",
    )
    status = models.CharField(max_length=20, choices=CASE_STATUS_CHOICES, default="REGISTERED")
    disposition_note = models.TextField(blank=True, default="")

    class Meta:
        ordering = ("-created_at", "reference")
        indexes = [
            models.Index(fields=("status", "-created_at"), name="case_status_created_idx"),
            models.Index(fields=("assigned_officer", "status"), name="case_officer_status_idx"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(status__in=tuple(code for code, _ in CASE_STATUS_CHOICES)),
                name="case_status_valid",
            ),
            models.CheckConstraint(
                condition=Q(complainant_resident__isnull=False) | ~Q(complainant_name=""),
                name="case_complainant_present",
            ),
        ]

    def __str__(self) -> str:
        return self.reference


class CaseActivity(TimeStampedUUIDModel):
    case = models.ForeignKey(ComplaintCase, on_delete=models.PROTECT, related_name="activities")
    activity_type = models.CharField(max_length=20, choices=ACTIVITY_TYPE_CHOICES)
    previous_status = models.CharField(max_length=20, blank=True, default="")
    new_status = models.CharField(max_length=20, blank=True, default="")
    note = models.TextField(blank=True, default="")
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )

    class Meta:
        ordering = ("created_at", "id")


class CaseAttachment(RecordedByModel):
    case = models.ForeignKey(ComplaintCase, on_delete=models.PROTECT, related_name="attachments")
    file = models.FileField(
        storage=private_case_storage,
        upload_to=case_attachment_upload_to,
        max_length=255,
    )
    original_filename = models.CharField(max_length=255)
    content_type = models.CharField(max_length=120, blank=True, default="")
    size_bytes = models.PositiveIntegerField()
    description = models.CharField(max_length=300, blank=True, default="")

    class Meta:
        ordering = ("-created_at", "id")
        constraints = [
            models.CheckConstraint(
                condition=Q(size_bytes__gte=1) & Q(size_bytes__lte=MAX_ATTACHMENT_BYTES),
                name="case_attachment_size_valid",
            ),
        ]
