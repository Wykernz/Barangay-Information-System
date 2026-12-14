from django.db import IntegrityError, transaction
from django.db.models import Q
from django.db.models.deletion import ProtectedError
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import APIException, PermissionDenied

from audit.models import AuditEvent

from .models import HousingUnit


class HousingLifecycleConflict(APIException):
    status_code = 409
    default_detail = "The housing unit cannot complete this operation."


def require_lifecycle_permissions(actor, operation):
    permission = (
        "households.delete_housingunit"
        if operation == "delete"
        else "households.change_housingunit"
    )

    if (
        not actor.is_authenticated
        or not actor.is_active
        or not actor.has_perms(("households.view_housingunit", permission))
    ):
        raise PermissionDenied("Your account is not permitted to perform this housing operation.")


def record_lifecycle_event(actor, unit, operation):
    AuditEvent.objects.create(
        actor=actor,
        action=f"households.housingunit.{operation}",
        target_type=unit._meta.label_lower,
        target_id=unit.pk,
        metadata={},
    )


def has_current_or_future_occupancy(unit):
    today = timezone.localdate()
    period = Q(valid_to__isnull=True) | Q(valid_to__gte=today)

    return (
        unit.occupancies.filter(period).exists()
        or unit.resident_occupancies.filter(period).exists()
    )


@transaction.atomic
def archive_housing_unit(*, actor, unit_id):
    require_lifecycle_permissions(actor, "archive")

    unit = get_object_or_404(
        HousingUnit.objects.select_for_update(),
        pk=unit_id,
    )

    if not unit.is_active:
        return unit

    if has_current_or_future_occupancy(unit):
        raise HousingLifecycleConflict(
            "Resolve current or scheduled occupancy before archiving this housing unit."
        )

    unit.is_active = False
    unit.save(update_fields=("is_active", "updated_at"))

    record_lifecycle_event(actor, unit, "archive")

    return unit


@transaction.atomic
def restore_housing_unit(*, actor, unit_id):
    require_lifecycle_permissions(actor, "restore")

    unit = get_object_or_404(
        HousingUnit.objects.select_for_update(),
        pk=unit_id,
    )

    if unit.is_active:
        return unit

    unit.is_active = True
    unit.save(update_fields=("is_active", "updated_at"))

    record_lifecycle_event(actor, unit, "restore")

    return unit


@transaction.atomic
def delete_housing_unit(*, actor, unit_id):
    require_lifecycle_permissions(actor, "delete")

    unit = get_object_or_404(
        HousingUnit.objects.select_for_update(),
        pk=unit_id,
    )

    if unit.occupancies.exists() or unit.resident_occupancies.exists():
        raise HousingLifecycleConflict(
            "This housing unit has occupancy history. Archive it instead."
        )

    locations = getattr(unit, "location_revisions", None)

    if locations is not None and locations.exists():
        raise HousingLifecycleConflict(
            "This housing unit has geographic history. Archive it instead."
        )

    try:
        with transaction.atomic():
            record_lifecycle_event(actor, unit, "delete")
            unit.delete()
    except (ProtectedError, IntegrityError) as error:
        raise HousingLifecycleConflict(
            "This housing unit has protected records and cannot be deleted."
        ) from error
