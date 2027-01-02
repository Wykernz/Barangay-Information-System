"""Transactional enrollment lifecycle for configurable assistance programs."""

from datetime import date

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from audit.services import record_event

from .models import (
    OPEN_ENROLLMENT_STATUSES,
    AssistanceProgram,
    ProgramEnrollment,
    ProgramEnrollmentHistory,
)


class AssistanceConflictError(Exception):
    """Raised on duplicate open enrollment or invalid status transition."""


ALLOWED_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "PENDING_VERIFICATION": ("ACTIVE", "REJECTED"),
    "ACTIVE": ("SUSPENDED", "EXITED"),
    "SUSPENDED": ("ACTIVE", "EXITED"),
    "EXITED": (),
    "REJECTED": (),
}

REASON_REQUIRED_STATUSES = ("SUSPENDED", "EXITED", "REJECTED")


@transaction.atomic
def enroll_household(*, actor, validated_data: dict) -> ProgramEnrollment:
    program = AssistanceProgram.objects.select_for_update().get(pk=validated_data["program"].pk)
    if not program.is_active:
        raise AssistanceConflictError("Cannot enroll a household in an inactive program.")

    household = validated_data["household"]
    if not household.is_active:
        raise ValidationError({"household": "Cannot enroll an inactive household."})

    primary_resident = validated_data.get("primary_resident")
    if primary_resident is not None and primary_resident.is_archived:
        raise ValidationError(
            {"primary_resident": "Cannot link an archived resident to a new enrollment."}
        )

    effective_from = validated_data["effective_from"]
    effective_to = validated_data.get("effective_to")
    if effective_to is not None and effective_to < effective_from:
        raise ValidationError({"effective_to": "effective_to cannot precede effective_from."})

    if ProgramEnrollment.objects.filter(
        program=program,
        household=household,
        status__in=OPEN_ENROLLMENT_STATUSES,
        effective_to__isnull=True,
    ).exists():
        raise AssistanceConflictError(
            "This household already has an open enrollment for the selected program."
        )

    enrollment = ProgramEnrollment.objects.create(
        program=program,
        household=household,
        primary_resident=primary_resident,
        external_beneficiary_id=validated_data.get("external_beneficiary_id", "").strip(),
        status="PENDING_VERIFICATION",
        effective_from=effective_from,
        effective_to=effective_to,
        verification_source=validated_data.get("verification_source", "").strip(),
        notes=validated_data.get("notes", ""),
        created_by=actor,
    )
    ProgramEnrollmentHistory.objects.create(
        enrollment=enrollment,
        previous_status="",
        new_status="PENDING_VERIFICATION",
        reason="Enrollment recorded for verification.",
        created_by=actor,
    )
    record_event(
        action="assistance.enrollment.created",
        target=enrollment,
        actor=actor,
        metadata={"program_code": program.code},
    )
    return enrollment


@transaction.atomic
def transition_enrollment(
    *,
    enrollment_id,
    new_status: str,
    reason: str,
    actor,
    effective_to: date | None = None,
) -> ProgramEnrollment:
    enrollment = ProgramEnrollment.objects.select_for_update().get(pk=enrollment_id)
    allowed = ALLOWED_TRANSITIONS.get(enrollment.status, ())
    if new_status not in allowed:
        raise AssistanceConflictError(
            f"Cannot transition enrollment from {enrollment.status} to {new_status}."
        )

    cleaned_reason = reason.strip()[:1000]
    if new_status in REASON_REQUIRED_STATUSES and not cleaned_reason:
        raise ValidationError({"reason": f"A reason is required when marking {new_status}."})

    if effective_to is not None:
        if effective_to < enrollment.effective_from:
            raise ValidationError({"effective_to": "effective_to cannot precede effective_from."})
        enrollment.effective_to = effective_to
    elif new_status == "EXITED" and enrollment.effective_to is None:
        today = timezone.localdate()
        if today >= enrollment.effective_from:
            enrollment.effective_to = today

    previous = enrollment.status
    enrollment.status = new_status
    enrollment.save(update_fields=("status", "effective_to"))

    ProgramEnrollmentHistory.objects.create(
        enrollment=enrollment,
        previous_status=previous,
        new_status=new_status,
        reason=cleaned_reason,
        created_by=actor,
    )
    record_event(
        action="assistance.enrollment.transitioned",
        target=enrollment,
        actor=actor,
        metadata={"previous_status": previous, "new_status": new_status},
    )
    return enrollment
