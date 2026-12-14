"""Transactional resident writes, lifecycle protection and revision history."""

import logging
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any

from django.contrib.auth.base_user import AbstractBaseUser
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from .base_contract import base_resident_contract
from .models import Resident, ResidentRevision
from .photos import resident_photo_path, resident_photo_storage

logger = logging.getLogger(__name__)

_pending_photos: ContextVar[list[str] | None] = ContextVar(
    "resident_pending_photos",
    default=None,
)


def _discard_new_photo(name: str) -> None:
    """Attempt compensation without masking the original write failure."""
    try:
        resident_photo_storage().delete(name)
    except Exception:
        logger.exception("Resident photo rollback cleanup failed.")


@contextmanager
def resident_write_transaction():
    """Own the API write transaction and compensate new photo files."""

    if _pending_photos.get() is not None:
        raise RuntimeError("Nested resident write transaction is unsupported.")

    pending: list[str] = []
    token = _pending_photos.set(pending)

    try:
        with transaction.atomic():
            yield
    except Exception:
        for name in reversed(pending):
            _discard_new_photo(name)
        raise
    finally:
        _pending_photos.reset(token)


class ResidentLifecycleConflict(APIException):
    status_code = 409
    default_detail = "The resident has unresolved relationships."
    default_code = "resident_lifecycle_conflict"


def resident_snapshot(resident: Resident) -> dict[str, Any]:
    return {
        **{
            name: getattr(resident, name)
            for name in (
                "reference",
                "given_name",
                "middle_name",
                "family_name",
                "suffix",
                "values",
                "verification_status",
                "sex",
                "civil_status",
                "nationality",
                "place_of_birth",
                "contact_number",
                "email",
                "residency_classification",
                "residency_status",
                "record_status",
                "purok",
                "is_archived",
            )
        },
        "form_definition": str(resident.form_definition_id),
        "birth_date": (resident.birth_date.isoformat() if resident.birth_date else None),
        "photo": resident.photo.name,
    }


def _record_revision(
    resident: Resident,
    actor: AbstractBaseUser,
) -> None:
    ResidentRevision.objects.create(
        resident=resident,
        changed_by=actor,
        snapshot=resident_snapshot(resident),
    )


def save_resident_profile(
    *,
    actor: AbstractBaseUser,
    validated_data: dict[str, Any],
    instance: Resident | None = None,
) -> Resident:
    data = dict(validated_data)

    if "is_archived" in data:
        raise ValidationError(
            {"is_archived": ("Use the dedicated resident archive or restore operation.")}
        )

    upload = data.pop("photo", None)
    stored = None

    try:
        with transaction.atomic():
            if instance is not None:
                resident = Resident.objects.select_for_update().get(pk=instance.pk)
            else:
                resident = None

            if resident is None and "form_definition" not in data:
                data["form_definition"] = base_resident_contract(actor)

            if upload is not None:
                stored = resident_photo_storage().save(
                    resident_photo_path(resident, ""),
                    upload,
                )
                pending = _pending_photos.get()

                if pending is not None:
                    pending.append(stored)

                data["photo"] = stored

            if resident is None:
                resident = Resident.objects.create(
                    created_by=actor,
                    **data,
                )
            else:
                for name, value in data.items():
                    setattr(resident, name, value)

                resident.save()

            _record_revision(resident, actor)

        return resident

    except Exception:
        # Compensate only the newly stored photo.
        # Existing photos and historical revisions remain intact.
        if stored:
            pending = _pending_photos.get()

            if pending is not None and stored in pending:
                pending.remove(stored)

            _discard_new_photo(stored)

        raise


def _ensure_archive_eligible(resident: Resident) -> None:
    from households.models import HouseholdMembership, HousingOccupant

    today = timezone.localdate()

    unresolved_period = Q(valid_to__isnull=True) | Q(valid_to__gte=today)

    if HouseholdMembership.objects.filter(
        unresolved_period,
        resident_id=resident.pk,
    ).exists():
        raise ResidentLifecycleConflict(
            "End or resolve current and scheduled household "
            "memberships before archiving this resident."
        )

    if HousingOccupant.objects.filter(
        unresolved_period,
        resident_id=resident.pk,
    ).exists():
        raise ResidentLifecycleConflict(
            "End or resolve current and scheduled housing occupancy before archiving this resident."
        )


@transaction.atomic
def set_resident_archive_state(
    *,
    actor: AbstractBaseUser,
    instance: Resident,
    archived: bool,
) -> Resident:
    """Change lifecycle state without modifying relationship history."""

    resident = Resident.objects.select_for_update().get(pk=instance.pk)

    # Repeated lifecycle requests are idempotent.
    if resident.is_archived == archived:
        return resident

    if archived:
        _ensure_archive_eligible(resident)

    resident.is_archived = archived
    resident.save(update_fields=("is_archived", "updated_at"))

    _record_revision(resident, actor)

    return resident
