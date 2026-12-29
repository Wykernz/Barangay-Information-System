from datetime import datetime

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from audit.services import record_event

from .models import (
    ACTIVE_SLOT_STATUSES,
    Appointment,
    AppointmentService,
    AppointmentStatusHistory,
    ServiceClosure,
    ServiceOperatingHour,
)

ALLOWED_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "SCHEDULED": ("APPROVED", "REJECTED", "CANCELLED", "COMPLETED", "NO_SHOW"),
    "APPROVED": ("COMPLETED", "CANCELLED", "NO_SHOW"),
    "REJECTED": (),
    "CANCELLED": (),
    "COMPLETED": (),
    "NO_SHOW": (),
}

REASON_REQUIRED_STATUSES = frozenset(("REJECTED", "CANCELLED"))


class AppointmentWorkflowError(ValueError):
    """Conflict or invalid transition returned as HTTP 409."""


def _validate_slot_availability(
    *,
    service: AppointmentService,
    scheduled_start: datetime,
    scheduled_end: datetime,
    exclude_appointment_id=None,
) -> None:
    if not service.is_active:
        raise AppointmentWorkflowError("This appointment service is inactive.")
    if scheduled_end <= scheduled_start:
        raise AppointmentWorkflowError("Appointment end time must be after the start time.")

    local_start = timezone.localtime(scheduled_start)
    local_end = timezone.localtime(scheduled_end)
    if local_start.date() != local_end.date():
        raise AppointmentWorkflowError("Appointments must start and end on the same day.")

    closed = ServiceClosure.objects.filter(
        Q(service=service) | Q(service__isnull=True),
        closed_on=local_start.date(),
        is_active=True,
    ).exists()
    if closed:
        raise AppointmentWorkflowError("This service or office is closed on the selected date.")

    configured_hours = ServiceOperatingHour.objects.filter(service=service, is_active=True)
    if configured_hours.exists():
        fits_window = configured_hours.filter(
            day_of_week=local_start.weekday(),
            opens_at__lte=local_start.time(),
            closes_at__gte=local_end.time(),
        ).exists()
        if not fits_window:
            raise AppointmentWorkflowError(
                "The requested slot is outside this service's configured operating hours."
            )

    overlapping = Appointment.objects.filter(
        service=service,
        status__in=ACTIVE_SLOT_STATUSES,
        scheduled_start__lt=scheduled_end,
        scheduled_end__gt=scheduled_start,
    )
    if exclude_appointment_id is not None:
        overlapping = overlapping.exclude(pk=exclude_appointment_id)
    if overlapping.count() >= service.capacity_per_slot:
        raise AppointmentWorkflowError(
            "This time slot has reached the configured capacity for this service."
        )


@transaction.atomic
def schedule_appointment(
    *,
    actor,
    service: AppointmentService,
    scheduled_start: datetime,
    scheduled_end: datetime,
    resident=None,
    visitor_name: str = "",
    purpose: str = "",
) -> Appointment:
    cleaned_visitor = visitor_name.strip()
    if resident is None and not cleaned_visitor:
        raise AppointmentWorkflowError("Select a resident or enter a visitor name.")

    locked_service = AppointmentService.objects.select_for_update().get(pk=service.pk)
    _validate_slot_availability(
        service=locked_service,
        scheduled_start=scheduled_start,
        scheduled_end=scheduled_end,
    )
    appointment = Appointment.objects.create(
        service=locked_service,
        resident=resident,
        visitor_name=cleaned_visitor,
        purpose=purpose.strip(),
        scheduled_start=scheduled_start,
        scheduled_end=scheduled_end,
        status="SCHEDULED",
        created_by=actor,
    )
    AppointmentStatusHistory.objects.create(
        appointment=appointment,
        previous_status="",
        new_status="SCHEDULED",
        reason="Initial appointment scheduled.",
        actor=actor,
        new_start=scheduled_start,
        new_end=scheduled_end,
    )
    record_event(
        action="appointments.scheduled",
        target=appointment,
        actor=actor,
        metadata={"service_id": str(locked_service.pk), "status": "SCHEDULED"},
    )
    return appointment


@transaction.atomic
def transition_appointment(
    *,
    actor,
    appointment: Appointment,
    new_status: str,
    reason: str = "",
) -> Appointment:
    cleaned_reason = reason.strip()
    if new_status in REASON_REQUIRED_STATUSES and not cleaned_reason:
        raise AppointmentWorkflowError(
            f"A reason is required to mark an appointment as {new_status.lower()}."
        )
    locked = Appointment.objects.select_for_update().get(pk=appointment.pk)
    allowed = ALLOWED_TRANSITIONS.get(locked.status, ())
    if new_status not in allowed:
        raise AppointmentWorkflowError(
            f"Cannot transition appointment from {locked.status} to {new_status}."
        )
    previous_status = locked.status
    locked.status = new_status
    locked.save(update_fields=("status", "updated_at"))
    AppointmentStatusHistory.objects.create(
        appointment=locked,
        previous_status=previous_status,
        new_status=new_status,
        reason=cleaned_reason,
        actor=actor,
    )
    record_event(
        action=f"appointments.{new_status.lower()}",
        target=locked,
        actor=actor,
        metadata={"previous_status": previous_status, "new_status": new_status},
    )
    return locked


@transaction.atomic
def reschedule_appointment(
    *,
    actor,
    appointment: Appointment,
    scheduled_start: datetime,
    scheduled_end: datetime,
    reason: str = "",
) -> Appointment:
    locked_service = AppointmentService.objects.select_for_update().get(pk=appointment.service_id)
    locked = Appointment.objects.select_for_update().get(pk=appointment.pk)
    if locked.status not in ACTIVE_SLOT_STATUSES:
        raise AppointmentWorkflowError(
            "Only scheduled or approved appointments can be rescheduled."
        )
    _validate_slot_availability(
        service=locked_service,
        scheduled_start=scheduled_start,
        scheduled_end=scheduled_end,
        exclude_appointment_id=locked.pk,
    )
    previous_start = locked.scheduled_start
    previous_end = locked.scheduled_end
    locked.scheduled_start = scheduled_start
    locked.scheduled_end = scheduled_end
    locked.save(update_fields=("scheduled_start", "scheduled_end", "updated_at"))
    AppointmentStatusHistory.objects.create(
        appointment=locked,
        previous_status=locked.status,
        new_status=locked.status,
        reason=reason.strip() or "Appointment rescheduled.",
        actor=actor,
        previous_start=previous_start,
        previous_end=previous_end,
        new_start=scheduled_start,
        new_end=scheduled_end,
    )
    record_event(
        action="appointments.rescheduled",
        target=locked,
        actor=actor,
        metadata={"service_id": str(locked_service.pk), "status": locked.status},
    )
    return locked
