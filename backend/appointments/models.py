import secrets

from django.conf import settings
from django.db import models
from django.db.models import Q

from common.models import RecordedByModel, TimeStampedUUIDModel

STATUS_CHOICES = (
    ("SCHEDULED", "Scheduled"),
    ("APPROVED", "Approved"),
    ("REJECTED", "Rejected"),
    ("CANCELLED", "Cancelled"),
    ("COMPLETED", "Completed"),
    ("NO_SHOW", "No-show"),
)

ACTIVE_SLOT_STATUSES = ("SCHEDULED", "APPROVED")

WEEKDAY_CHOICES = (
    (0, "Monday"),
    (1, "Tuesday"),
    (2, "Wednesday"),
    (3, "Thursday"),
    (4, "Friday"),
    (5, "Saturday"),
    (6, "Sunday"),
)


def generate_appointment_reference() -> str:
    return f"APT-{secrets.token_hex(5).upper()}"


class AppointmentService(RecordedByModel):
    name = models.CharField(max_length=150, unique=True)
    description = models.CharField(max_length=500, blank=True, default="")
    duration_minutes = models.PositiveIntegerField(default=30)
    capacity_per_slot = models.PositiveIntegerField(default=1)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name", "id")
        constraints = [
            models.CheckConstraint(
                condition=Q(duration_minutes__gte=5) & Q(duration_minutes__lte=480),
                name="appointment_service_duration_valid",
            ),
            models.CheckConstraint(
                condition=Q(capacity_per_slot__gte=1),
                name="appointment_service_capacity_positive",
            ),
        ]

    def __str__(self) -> str:
        return self.name


class ServiceOperatingHour(RecordedByModel):
    service = models.ForeignKey(
        AppointmentService, on_delete=models.PROTECT, related_name="operating_hours"
    )
    day_of_week = models.PositiveSmallIntegerField(choices=WEEKDAY_CHOICES)
    opens_at = models.TimeField()
    closes_at = models.TimeField()
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("service", "day_of_week", "opens_at")
        constraints = [
            models.CheckConstraint(
                condition=Q(day_of_week__gte=0) & Q(day_of_week__lte=6),
                name="service_hour_weekday_valid",
            ),
            models.CheckConstraint(
                condition=Q(closes_at__gt=models.F("opens_at")),
                name="service_hour_window_valid",
            ),
        ]


class ServiceClosure(RecordedByModel):
    service = models.ForeignKey(
        AppointmentService,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="closures",
    )
    closed_on = models.DateField()
    reason = models.CharField(max_length=300, blank=True, default="")
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("-closed_on", "id")


class Appointment(RecordedByModel):
    reference = models.CharField(
        max_length=20, unique=True, default=generate_appointment_reference, editable=False
    )
    service = models.ForeignKey(
        AppointmentService, on_delete=models.PROTECT, related_name="appointments"
    )
    resident = models.ForeignKey(
        "profiling.Resident",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="appointments",
    )
    visitor_name = models.CharField(max_length=150, blank=True, default="")
    purpose = models.CharField(max_length=500, blank=True, default="")
    scheduled_start = models.DateTimeField()
    scheduled_end = models.DateTimeField()
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="SCHEDULED")

    class Meta:
        ordering = ("scheduled_start", "reference")
        indexes = [
            models.Index(
                fields=("service", "scheduled_start", "scheduled_end"),
                name="appointment_service_slot_idx",
            ),
            models.Index(fields=("status", "scheduled_start"), name="appointment_status_start_idx"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(scheduled_end__gt=models.F("scheduled_start")),
                name="appointment_window_valid",
            ),
            models.CheckConstraint(
                condition=Q(resident__isnull=False) | ~Q(visitor_name=""),
                name="appointment_subject_present",
            ),
            models.CheckConstraint(
                condition=Q(status__in=tuple(code for code, _ in STATUS_CHOICES)),
                name="appointment_status_valid",
            ),
        ]

    def __str__(self) -> str:
        return self.reference


class AppointmentStatusHistory(TimeStampedUUIDModel):
    appointment = models.ForeignKey(Appointment, on_delete=models.PROTECT, related_name="history")
    previous_status = models.CharField(max_length=20, blank=True, default="")
    new_status = models.CharField(max_length=20, choices=STATUS_CHOICES)
    reason = models.CharField(max_length=500, blank=True, default="")
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    previous_start = models.DateTimeField(null=True, blank=True)
    previous_end = models.DateTimeField(null=True, blank=True)
    new_start = models.DateTimeField(null=True, blank=True)
    new_end = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("created_at", "id")
