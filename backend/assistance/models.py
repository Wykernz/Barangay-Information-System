import secrets

from django.db import models
from django.db.models import Q

from common.models import RecordedByModel


def generate_enrollment_reference() -> str:
    return f"AST-{secrets.token_hex(5).upper()}"


ENROLLMENT_STATUS_CHOICES = (
    ("PENDING_VERIFICATION", "Pending verification"),
    ("ACTIVE", "Active"),
    ("SUSPENDED", "Suspended"),
    ("EXITED", "Exited"),
    ("REJECTED", "Rejected"),
)

OPEN_ENROLLMENT_STATUSES = ("PENDING_VERIFICATION", "ACTIVE", "SUSPENDED")


class AssistanceProgram(RecordedByModel):
    code = models.CharField(max_length=40, unique=True)
    name = models.CharField(max_length=150, unique=True)
    sponsoring_agency = models.CharField(max_length=150, blank=True, default="")
    description = models.TextField(blank=True, default="", max_length=2000)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name", "id")

    def __str__(self) -> str:
        return f"{self.code} · {self.name}"


class ProgramEnrollment(RecordedByModel):
    reference = models.CharField(
        max_length=20,
        unique=True,
        default=generate_enrollment_reference,
        editable=False,
    )
    program = models.ForeignKey(
        AssistanceProgram,
        on_delete=models.PROTECT,
        related_name="enrollments",
    )
    household = models.ForeignKey(
        "households.Household",
        on_delete=models.PROTECT,
        related_name="assistance_enrollments",
    )
    primary_resident = models.ForeignKey(
        "profiling.Resident",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="assistance_enrollments",
    )
    external_beneficiary_id = models.CharField(max_length=80, blank=True, default="")
    status = models.CharField(
        max_length=24,
        choices=ENROLLMENT_STATUS_CHOICES,
        default="PENDING_VERIFICATION",
    )
    effective_from = models.DateField()
    effective_to = models.DateField(null=True, blank=True)
    verification_source = models.CharField(max_length=150, blank=True, default="")
    notes = models.TextField(blank=True, default="", max_length=2000)

    class Meta:
        ordering = ("-effective_from", "-created_at", "-id")
        constraints = [
            models.CheckConstraint(
                condition=Q(effective_to__isnull=True)
                | Q(effective_to__gte=models.F("effective_from")),
                name="assistance_enrollment_dates_valid",
            ),
            models.UniqueConstraint(
                fields=("program", "household"),
                condition=Q(
                    status__in=OPEN_ENROLLMENT_STATUSES,
                    effective_to__isnull=True,
                ),
                name="assistance_one_open_enrollment_per_program_household",
            ),
        ]


class ProgramEnrollmentHistory(RecordedByModel):
    enrollment = models.ForeignKey(
        ProgramEnrollment,
        on_delete=models.PROTECT,
        related_name="history",
    )
    previous_status = models.CharField(max_length=24, blank=True, default="")
    new_status = models.CharField(max_length=24, choices=ENROLLMENT_STATUS_CHOICES)
    reason = models.TextField(blank=True, default="", max_length=1000)

    class Meta:
        ordering = ("-created_at", "-id")
