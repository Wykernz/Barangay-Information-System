"""Transactional household membership and housing occupancy workflows."""

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, timedelta
from uuid import UUID

from django.db import transaction
from django.utils import timezone

from accounts.models import User
from profiling.models import Resident

from .models import Family, Household, HouseholdMembership, HouseholdOccupancy, HousingUnit


class HouseholdWorkflowError(ValueError):
    pass


def _locked_history(resident_id: UUID) -> tuple[Resident, list[HouseholdMembership]]:
    """Lock resident -> ordered membership rows, including every future segment.

    All cooperating membership mutations use this order. Household rows (ordered
    by UUID) and a selected family are locked afterwards, never before resident.
    Raw ORM/SQL writers and archive lifecycle rules are outside this contract.
    """
    resident = Resident.objects.select_for_update().filter(pk=resident_id).first()
    if resident is None:
        raise HouseholdWorkflowError("This resident is no longer available.")
    history = list(
        HouseholdMembership.objects.select_for_update()
        .filter(resident_id=resident_id)
        .order_by("valid_from", "pk")
    )
    if sum(item.valid_to is None for item in history) > 1:
        raise HouseholdWorkflowError(
            "Multiple open household memberships require administrative review."
        )
    for previous, following in zip(history, history[1:]):
        if previous.valid_to is None or previous.valid_to >= following.valid_from:
            raise HouseholdWorkflowError(
                "Overlapping household membership history requires administrative review."
            )
    families = dict(
        Family.objects.filter(
            pk__in=[item.family_id for item in history if item.family_id]
        ).values_list("pk", "household_id")
    )
    if any(
        item.family_id and families.get(item.family_id) != item.household_id for item in history
    ):
        raise HouseholdWorkflowError("Inconsistent historical family assignment requires review.")
    return resident, history


def _locked_member(
    membership: HouseholdMembership,
) -> tuple[Resident, list[HouseholdMembership], HouseholdMembership]:
    # Do not trust the resident ID or closed-state cached in a serializer/object.
    resident_id = (
        HouseholdMembership.objects.filter(pk=membership.pk)
        .values_list("resident_id", flat=True)
        .first()
    )
    if resident_id is None:
        raise HouseholdWorkflowError("This membership is no longer available.")
    resident, history = _locked_history(resident_id)
    for item in history:
        if item.pk == membership.pk:
            return resident, history, item
    raise HouseholdWorkflowError("Membership identity changed; reload before trying again.")


@contextmanager
def membership_for_update(*, membership: HouseholdMembership) -> Iterator[HouseholdMembership]:
    """Validate a direct period PATCH against locked history, not a stale instance."""
    with transaction.atomic():
        _, _, locked = _locked_member(membership)
        yield locked


def _households_for_update(*ids: UUID) -> dict[UUID, Household]:
    rows = {
        row.pk: row
        for row in Household.objects.select_for_update().filter(pk__in=ids).order_by("pk")
    }
    if len(rows) != len(set(ids)):
        raise HouseholdWorkflowError(
            "A household is no longer available; reload before trying again."
        )
    return rows


def _require_admission(resident: Resident, household: Household) -> None:
    if resident.is_archived:
        raise HouseholdWorkflowError("Archived residents cannot receive a new membership.")
    if not household.is_active:
        raise HouseholdWorkflowError("Choose an active destination household.")


def _family_for_update(family: Family | None, household_id: UUID) -> Family | None:
    if family is None:
        return None
    current = Family.objects.select_for_update().filter(pk=family.pk).first()
    if current is None or current.household_id != household_id or not current.is_active:
        raise HouseholdWorkflowError("Choose an active family in this household.")
    return current


def _require_clear_period(
    history: list[HouseholdMembership], start: date, *, exclude: UUID | None = None
) -> None:
    # Every newly admitted segment is open, so it must start after all other ends.
    if any(
        item.pk != exclude and (item.valid_to is None or item.valid_to >= start) for item in history
    ):
        raise HouseholdWorkflowError(
            "The new membership would overlap existing historical periods."
        )


@transaction.atomic
def reassign_family(
    *, actor: User, membership: HouseholdMembership, family: Family | None, effective_date: date
) -> tuple[HouseholdMembership, HouseholdMembership]:
    _, history, locked = _locked_member(membership)
    if locked.valid_to is not None:
        raise HouseholdWorkflowError("Only an open membership can change family.")
    if effective_date <= locked.valid_from or effective_date > timezone.localdate():
        raise HouseholdWorkflowError("Choose a date after membership start and on or before today.")
    # This changes family within the same household, not household admission.
    # Preserve existing eligibility: the chosen family must be active, but do
    # not invent resident/household archive rules for an existing membership.
    _households_for_update(locked.household_id)
    family = _family_for_update(family, locked.household_id)
    if locked.family_id == (family.pk if family else None):
        raise HouseholdWorkflowError("This member already has that family assignment.")
    _require_clear_period(history, effective_date, exclude=locked.pk)
    locked.valid_to = _previous_day(effective_date)
    locked.save(update_fields=("valid_to", "updated_at"))
    created = HouseholdMembership.objects.create(
        resident=locked.resident,
        household=locked.household,
        family=family,
        relationship=locked.relationship,
        is_head=locked.is_head,
        occupancy_type=locked.occupancy_type,
        valid_from=effective_date,
        created_by=actor,
    )
    return locked, created


def _previous_day(effective_date: date) -> date:
    return effective_date - timedelta(days=1)


@transaction.atomic
def assign_resident(
    *,
    actor: User,
    resident: Resident,
    household: Household,
    relationship: str = "",
    occupancy_type: str,
    effective_date: date,
    is_head: bool = False,
    family: Family | None = None,
) -> HouseholdMembership:
    resident, history = _locked_history(resident.pk)
    if any(item.valid_to is None for item in history):
        raise HouseholdWorkflowError(
            "Resident already has a current household membership. Transfer it instead."
        )
    household = _households_for_update(household.pk)[household.pk]
    _require_admission(resident, household)
    family = _family_for_update(family, household.pk)
    _require_clear_period(history, effective_date)
    return HouseholdMembership.objects.create(
        resident=resident,
        household=household,
        family=family,
        relationship=relationship,
        occupancy_type=occupancy_type,
        is_head=is_head,
        valid_from=effective_date,
        created_by=actor,
    )


@transaction.atomic
def end_membership(
    *, actor: User, membership: HouseholdMembership, effective_date: date
) -> HouseholdMembership:
    _, _, locked = _locked_member(membership)
    if locked.valid_to is not None:
        raise HouseholdWorkflowError("This membership is already closed.")
    if effective_date < locked.valid_from:
        raise HouseholdWorkflowError("End date must not precede the membership start date.")
    locked.valid_to = effective_date
    locked.save(update_fields=("valid_to", "updated_at"))
    return locked


@transaction.atomic
def transfer_resident(
    *,
    actor: User,
    membership: HouseholdMembership,
    destination_household: Household,
    relationship: str = "",
    occupancy_type: str,
    effective_date: date,
    is_head: bool = False,
) -> tuple[HouseholdMembership, HouseholdMembership]:
    resident, history, locked = _locked_member(membership)
    if locked.valid_to is not None:
        raise HouseholdWorkflowError("Only a current membership can be transferred.")
    if destination_household.pk == locked.household_id:
        raise HouseholdWorkflowError("Choose a different destination household.")
    if effective_date <= locked.valid_from:
        raise HouseholdWorkflowError(
            "Transfer date must be later than the current membership start date."
        )
    households = _households_for_update(locked.household_id, destination_household.pk)
    destination_household = households[destination_household.pk]
    _require_admission(resident, destination_household)
    _require_clear_period(history, effective_date, exclude=locked.pk)
    locked.valid_to = _previous_day(effective_date)
    locked.save(update_fields=("valid_to", "updated_at"))
    created = HouseholdMembership.objects.create(
        resident=locked.resident,
        household=destination_household,
        relationship=relationship,
        occupancy_type=occupancy_type,
        is_head=is_head,
        valid_from=effective_date,
        created_by=actor,
    )
    return locked, created


def _locked_occupancy_history(
    household_id: UUID,
) -> tuple[Household, list[HouseholdOccupancy]]:
    """Lock household first, then its complete occupancy timeline."""
    household = (
        Household.objects.select_for_update()
        .filter(pk=household_id)
        .first()
    )
    if household is None:
        raise HouseholdWorkflowError(
            "This household is no longer available."
        )

    history = list(
        HouseholdOccupancy.objects.select_for_update()
        .filter(household_id=household_id)
        .order_by("valid_from", "pk")
    )

    if sum(item.valid_to is None for item in history) > 1:
        raise HouseholdWorkflowError(
            "Multiple open housing assignments require administrative review."
        )

    for item in history:
        if item.valid_to is not None and item.valid_to < item.valid_from:
            raise HouseholdWorkflowError(
                "Invalid housing occupancy dates require administrative review."
            )

    for previous, following in zip(history, history[1:]):
        if previous.valid_to is None or previous.valid_to >= following.valid_from:
            raise HouseholdWorkflowError(
                "Overlapping housing occupancy history requires administrative review."
            )

    return household, history


@contextmanager
def occupancy_for_update(
    *, occupancy: HouseholdOccupancy
) -> Iterator[HouseholdOccupancy]:
    """Validate direct period updates under the household-first lock."""
    with transaction.atomic():
        household_id = (
            HouseholdOccupancy.objects.filter(pk=occupancy.pk)
            .values_list("household_id", flat=True)
            .first()
        )

        if household_id is None:
            raise HouseholdWorkflowError(
                "This housing assignment is no longer available."
            )

        _, history = _locked_occupancy_history(household_id)

        for item in history:
            if item.pk == occupancy.pk:
                # Serialize period changes with housing lifecycle operations.
                HousingUnit.objects.select_for_update().get(
                    pk=item.housing_unit_id
                )
                yield item
                return

        raise HouseholdWorkflowError(
            "Housing assignment changed; reload before trying again."
        )


@transaction.atomic
def move_household(
    *,
    actor,
    household: Household,
    housing_unit: HousingUnit,
    effective_date: date,
) -> tuple[HouseholdOccupancy | None, HouseholdOccupancy]:
    household, history = _locked_occupancy_history(household.pk)

    ended = next(
        (item for item in history if item.valid_to is None),
        None,
    )
    if ended:
        if ended.housing_unit_id == housing_unit.pk:
            raise HouseholdWorkflowError("This household already occupies that housing unit.")
        if effective_date <= ended.valid_from:
            raise HouseholdWorkflowError(
                "Move date must be later than the current occupancy start date."
            )
    if any(
        (ended is None or item.pk != ended.pk)
        and (item.valid_to is None or item.valid_to >= effective_date)
        for item in history
    ):
        raise HouseholdWorkflowError(
            "The new housing assignment would overlap existing historical periods."
        )

    housing_unit = (
        HousingUnit.objects.select_for_update()
        .filter(pk=housing_unit.pk)
        .first()
    )

    if housing_unit is None or not housing_unit.is_active:
        raise HouseholdWorkflowError(
            "The destination housing unit is no longer available."
        )

    if ended is not None:
        ended.valid_to = _previous_day(effective_date)
        ended.save(update_fields=("valid_to", "updated_at"))

    created = HouseholdOccupancy.objects.create(
        household=household,
        housing_unit=housing_unit,
        valid_from=effective_date,
        created_by=actor,
    )
    return ended, created
