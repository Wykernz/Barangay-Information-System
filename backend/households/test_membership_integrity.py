"""Membership invariants on synthetic data in the isolated acceptance database."""

from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import pytest
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.db import IntegrityError, connection, transaction
from django.utils import timezone
from rest_framework.test import APIClient

from audit.models import AuditEvent
from profiling.models import FormDefinition, Resident

from .models import Family, Household, HouseholdMembership
from .serializers import MembershipAssignmentSerializer, MembershipTransferSerializer
from .services import (
    HouseholdWorkflowError,
    assign_resident,
    end_membership,
    reassign_family,
    transfer_resident,
)

pytestmark = pytest.mark.django_db


def make_registry() -> SimpleNamespace:
    tag = uuid4().hex
    actor = get_user_model().objects.create_superuser(username=f"synthetic-reg01-{tag}")
    form = FormDefinition.objects.create(module="residents", name=f"Synthetic REG01 {tag}")
    resident = Resident.objects.create(
        form_definition=form,
        given_name="Synthetic",
        family_name=f"REG01 {tag}",
        created_by=actor,
    )
    first = Household.objects.create(label=f"Synthetic first {tag}", created_by=actor)
    second = Household.objects.create(label=f"Synthetic second {tag}", created_by=actor)
    family = Family.objects.create(household=first, label="Synthetic Family A")
    other_family = Family.objects.create(household=first, label="Synthetic Family B")
    foreign_family = Family.objects.create(household=second, label="Synthetic foreign family")
    return SimpleNamespace(
        actor=actor,
        form=form,
        resident=resident,
        first=first,
        second=second,
        family=family,
        other_family=other_family,
        foreign_family=foreign_family,
        today=timezone.localdate(),
    )


@pytest.fixture
def registry():
    return make_registry()


def assign(registry, *, start=None, household=None, family=None):
    return assign_resident(
        actor=registry.actor,
        resident=registry.resident,
        household=household or registry.first,
        relationship="Member",
        occupancy_type="FAMILY_MEMBER",
        effective_date=start or registry.today,
        family=family,
    )


@pytest.mark.parametrize("offset", [-10, 60])
def test_future_open_rejects_another_assignment_at_any_date(registry, offset):
    first = assign(registry, start=registry.today + timedelta(days=30))
    with pytest.raises(HouseholdWorkflowError):
        assign(registry, start=registry.today + timedelta(days=offset), household=registry.second)
    first.refresh_from_db()
    assert first.valid_to is None
    assert HouseholdMembership.objects.filter(resident=registry.resident).count() == 1


@pytest.mark.parametrize("offset", [-5, 0])
def test_new_open_period_cannot_overlap_closed_history(registry, offset):
    end = registry.today - timedelta(days=10)
    old = HouseholdMembership.objects.create(
        resident=registry.resident,
        household=registry.first,
        valid_from=end - timedelta(days=20),
        valid_to=end,
    )
    with pytest.raises(HouseholdWorkflowError):
        assign(registry, start=end + timedelta(days=offset), household=registry.second)
    old.refresh_from_db()
    assert old.valid_to == end
    assert HouseholdMembership.objects.filter(resident=registry.resident).count() == 1


def client_for(registry):
    client = APIClient()
    client.force_login(registry.actor)
    return client


def transfer(registry, membership, *, start=None):
    return transfer_resident(
        actor=registry.actor,
        membership=membership,
        destination_household=registry.second,
        relationship="Member",
        occupancy_type="FAMILY_MEMBER",
        effective_date=start or registry.today,
    )


@pytest.mark.parametrize("offset", [-30, 0, 30])
def test_valid_assignment_including_future_dates(registry, offset):
    start = registry.today + timedelta(days=offset)
    row = assign(registry, start=start, family=registry.family)
    assert row.valid_from == start and row.valid_to is None
    assert row.family_id == registry.family.pk
    assert row.created_by_id == registry.actor.pk


def test_ordinary_duplicate_open_assignment_is_rejected(registry):
    assign(registry, start=registry.today - timedelta(days=10))
    with pytest.raises(HouseholdWorkflowError, match="Transfer it instead"):
        assign(registry, household=registry.second)


def test_assignment_after_closed_history_preserves_it(registry):
    start = registry.today - timedelta(days=30)
    old = assign(registry, start=start)
    end_membership(actor=registry.actor, membership=old, effective_date=start + timedelta(days=10))
    snapshot = HouseholdMembership.objects.filter(pk=old.pk).values().get()
    new = assign(registry, start=start + timedelta(days=11), household=registry.second)
    assert new.valid_to is None
    assert HouseholdMembership.objects.filter(pk=old.pk).values().get() == snapshot


@pytest.mark.parametrize("offset", [0, 30])
def test_valid_transfer_including_future_dates(registry, offset):
    old = assign(registry, start=registry.today - timedelta(days=30), family=registry.family)
    effective = registry.today + timedelta(days=offset)
    ended, new = transfer(registry, old, start=effective)
    assert ended.pk == old.pk and ended.valid_to == effective - timedelta(days=1)
    assert new.valid_from == effective and new.valid_to is None
    assert new.household_id == registry.second.pk
    assert new.family_id is None
    assert ended.family_id == registry.family.pk


@pytest.mark.parametrize("kind", ["same_household", "same_day", "inactive_destination"])
def test_failed_transfer_preserves_original_and_audit(registry, kind):
    old = assign(registry, start=registry.today - timedelta(days=30))
    before = HouseholdMembership.objects.filter(pk=old.pk).values().get()
    audits = AuditEvent.objects.filter(target_id=old.pk).count()
    destination = registry.first if kind == "same_household" else registry.second
    if kind == "inactive_destination":
        Household.objects.filter(pk=destination.pk).update(is_active=False)
    with pytest.raises(HouseholdWorkflowError):
        transfer_resident(
            actor=registry.actor,
            membership=old,
            destination_household=destination,
            relationship="Member",
            occupancy_type="FAMILY_MEMBER",
            effective_date=old.valid_from if kind == "same_day" else registry.today,
        )
    assert HouseholdMembership.objects.filter(pk=old.pk).values().get() == before
    assert HouseholdMembership.objects.filter(resident=registry.resident).count() == 1
    assert AuditEvent.objects.filter(target_id=old.pk).count() == audits


def test_exception_during_transfer_creation_rolls_back_end_and_audit(registry):
    old = assign(registry, start=registry.today - timedelta(days=30))
    audits = AuditEvent.objects.filter(target_id=old.pk).count()
    with patch.object(
        HouseholdMembership.objects, "create", side_effect=RuntimeError("Synthetic failure")
    ):
        with pytest.raises(RuntimeError, match="Synthetic failure"):
            transfer(registry, old)
    old.refresh_from_db()
    assert old.valid_to is None
    assert HouseholdMembership.objects.filter(resident=registry.resident).count() == 1
    assert AuditEvent.objects.filter(target_id=old.pk).count() == audits


@pytest.mark.parametrize("operation", ["assign", "transfer", "family", "end", "patch"])
@pytest.mark.parametrize("ambiguity", ["multiple_open", "overlapping_closed"])
def test_ambiguous_legacy_history_is_refused_without_repair(registry, operation, ambiguity):
    old = assign(registry, start=registry.today - timedelta(days=20))
    if ambiguity == "multiple_open":
        HouseholdMembership.objects.create(
            resident=registry.resident,
            household=registry.second,
            valid_from=registry.today + timedelta(days=20),
        )
    else:
        for start, end in [(-60, -40), (-45, -30)]:
            HouseholdMembership.objects.create(
                resident=registry.resident,
                household=registry.first,
                valid_from=registry.today + timedelta(days=start),
                valid_to=registry.today + timedelta(days=end),
            )
    before = list(
        HouseholdMembership.objects.filter(resident=registry.resident).order_by("pk").values()
    )
    if operation == "patch":
        response = client_for(registry).patch(
            f"/api/v1/household-memberships/{old.pk}/", {"valid_to": registry.today.isoformat()}
        )
        assert response.status_code == 409
        assert "review" in response.data["detail"]
    else:
        with pytest.raises(HouseholdWorkflowError, match="review"):
            if operation == "assign":
                assign(registry)
            elif operation == "transfer":
                transfer(registry, old)
            elif operation == "family":
                reassign_family(
                    actor=registry.actor,
                    membership=old,
                    family=registry.family,
                    effective_date=registry.today,
                )
            else:
                end_membership(actor=registry.actor, membership=old, effective_date=registry.today)
    assert (
        list(HouseholdMembership.objects.filter(resident=registry.resident).order_by("pk").values())
        == before
    )


@pytest.mark.parametrize("participant", ["resident", "household", "family"])
def test_stale_assignment_serializer_does_not_admit_inactive_participant(registry, participant):
    serializer = MembershipAssignmentSerializer(
        data={
            "resident": str(registry.resident.pk),
            "family": str(registry.family.pk),
            "effective_date": registry.today.isoformat(),
            "relationship": "Member",
        }
    )
    assert serializer.is_valid(), serializer.errors
    if participant == "resident":
        Resident.objects.filter(pk=registry.resident.pk).update(is_archived=True)
    elif participant == "household":
        Household.objects.filter(pk=registry.first.pk).update(is_active=False)
    else:
        Family.objects.filter(pk=registry.family.pk).update(is_active=False)
    with pytest.raises(HouseholdWorkflowError):
        assign_resident(actor=registry.actor, household=registry.first, **serializer.validated_data)
    assert not HouseholdMembership.objects.filter(resident=registry.resident).exists()


def test_stale_transfer_serializer_cannot_admit_inactive_destination(registry):
    old = assign(registry, start=registry.today - timedelta(days=30))
    serializer = MembershipTransferSerializer(
        data={
            "destination_household": str(registry.second.pk),
            "effective_date": registry.today,
            "relationship": "Member",
        }
    )
    assert serializer.is_valid(), serializer.errors
    Household.objects.filter(pk=registry.second.pk).update(is_active=False)
    with pytest.raises(HouseholdWorkflowError):
        transfer_resident(actor=registry.actor, membership=old, **serializer.validated_data)
    old.refresh_from_db()
    assert old.valid_to is None


@pytest.mark.parametrize("operation", ["assign", "family"])
def test_foreign_household_family_is_rejected(registry, operation):
    if operation == "assign":
        with pytest.raises(HouseholdWorkflowError):
            assign(registry, family=registry.foreign_family)
    else:
        old = assign(registry, start=registry.today - timedelta(days=30))
        with pytest.raises(HouseholdWorkflowError):
            reassign_family(
                actor=registry.actor,
                membership=old,
                family=registry.foreign_family,
                effective_date=registry.today,
            )
        old.refresh_from_db()
        assert old.valid_to is None


def test_stale_family_is_rechecked_and_existing_flags_preserved(registry):
    old = assign(registry, start=registry.today - timedelta(days=30), family=registry.family)
    old.is_head = True
    old.save(update_fields=("is_head",))
    Family.objects.filter(pk=registry.other_family.pk).update(is_active=False)
    with pytest.raises(HouseholdWorkflowError):
        reassign_family(
            actor=registry.actor,
            membership=old,
            family=registry.other_family,
            effective_date=registry.today,
        )
    Family.objects.filter(pk=registry.other_family.pk).update(is_active=True)
    ended, new = reassign_family(
        actor=registry.actor,
        membership=old,
        family=registry.other_family,
        effective_date=registry.today,
    )
    assert ended.is_head and new.is_head
    assert ended.relationship == new.relationship == "Member"
    assert ended.valid_to == registry.today - timedelta(days=1)
    assert new.family_id == registry.other_family.pk


@pytest.mark.parametrize("date_kind", ["same_day", "future"])
def test_existing_family_date_restrictions_remain(registry, date_kind):
    old = assign(registry, start=registry.today - timedelta(days=30))
    effective = old.valid_from if date_kind == "same_day" else registry.today + timedelta(days=1)
    with pytest.raises(HouseholdWorkflowError):
        reassign_family(
            actor=registry.actor, membership=old, family=registry.family, effective_date=effective
        )


def test_end_allowed_for_inactive_participants_but_closed_history_not_rewritten(registry):
    old = assign(registry, start=registry.today - timedelta(days=30), family=registry.family)
    Resident.objects.filter(pk=registry.resident.pk).update(is_archived=True)
    Household.objects.filter(pk=registry.first.pk).update(is_active=False)
    Family.objects.filter(pk=registry.family.pk).update(is_active=False)
    ended = end_membership(actor=registry.actor, membership=old, effective_date=registry.today)
    assert ended.valid_to == registry.today
    with pytest.raises(HouseholdWorkflowError, match="already closed"):
        end_membership(actor=registry.actor, membership=old, effective_date=registry.today)
    with pytest.raises(HouseholdWorkflowError):
        transfer(registry, old)


def test_transfer_can_leave_inactive_source_household(registry):
    old = assign(registry, start=registry.today - timedelta(days=30))
    Household.objects.filter(pk=registry.first.pk).update(is_active=False)
    _, new = transfer(registry, old)
    assert new.household_id == registry.second.pk


def test_archived_resident_cannot_transfer_into_new_household(registry):
    old = assign(registry, start=registry.today - timedelta(days=30))
    Resident.objects.filter(pk=registry.resident.pk).update(is_archived=True)
    with pytest.raises(HouseholdWorkflowError, match="Archived"):
        transfer(registry, old)
    old.refresh_from_db()
    assert old.valid_to is None


@pytest.mark.parametrize("participant", ["resident", "household"])
def test_family_change_preserves_existing_participant_eligibility(registry, participant):
    old = assign(registry, start=registry.today - timedelta(days=30))
    if participant == "resident":
        Resident.objects.filter(pk=registry.resident.pk).update(is_archived=True)
    else:
        Household.objects.filter(pk=registry.first.pk).update(is_active=False)
    _, new = reassign_family(
        actor=registry.actor, membership=old, family=registry.family, effective_date=registry.today
    )
    assert new.family_id == registry.family.pk


def test_direct_api_admission_defaults_permissions_and_audit(registry):
    client = client_for(registry)
    url = f"/api/v1/households/{registry.first.pk}/members/"
    response = client.post(
        url, {"resident": str(registry.resident.pk), "effective_date": registry.today.isoformat()}
    )
    assert response.status_code == 201, response.data
    row = HouseholdMembership.objects.get(pk=response.data["id"])
    event = AuditEvent.objects.get(target_id=row.pk, action="households.householdmembership.create")
    assert event.actor_id == registry.actor.pk and event.correlation_id is not None
    assert response["Cache-Control"] == "private, no-store"
    assert row.relationship == ""
    assert client.post("/api/v1/household-memberships/", {}).status_code == 405
    ordinary = get_user_model().objects.create_user(username=f"synthetic-denied-{uuid4().hex}")
    try:
        client.logout()
        client.force_login(ordinary)
        assert (
            client.post(
                url,
                {
                    "resident": str(registry.resident.pk),
                    "effective_date": registry.today.isoformat(),
                },
            ).status_code
            == 403
        )
        assert (
            client.patch(
                f"/api/v1/household-memberships/{row.pk}/", {"valid_to": registry.today.isoformat()}
            ).status_code
            == 403
        )
    finally:
        ordinary.delete()


def test_direct_api_future_admission_and_period_history_guards(registry):
    old = assign(registry, start=registry.today + timedelta(days=30))
    client = client_for(registry)
    response = client.post(
        f"/api/v1/households/{registry.second.pk}/members/",
        {
            "resident": str(registry.resident.pk),
            "effective_date": registry.today.isoformat(),
        },
    )
    assert response.status_code == 409
    url = f"/api/v1/household-memberships/{old.pk}/"
    assert client.patch(url, {"valid_to": registry.today.isoformat()}).status_code == 400
    assert client.patch(url, {"resident": str(uuid4())}).status_code == 400
    assert client.patch(url, {"is_head": True}).status_code == 400
    end = old.valid_from + timedelta(days=1)
    assert client.patch(url, {"valid_to": end.isoformat()}).status_code == 200
    assert client.patch(url, {"valid_to": None}, format="json").status_code == 400
    assert client.patch(url, {"valid_to": (end + timedelta(days=1)).isoformat()}).status_code == 400
    assert client.patch(url, {"valid_to": end.isoformat()}).status_code == 200


def test_proposed_unique_open_index_accepts_service_transitions(registry):
    with transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute(
                "CREATE UNIQUE INDEX reg01_proposed_unique_open ON "
                "households_householdmembership (resident_id) WHERE valid_to IS NULL"
            )
        old = assign(registry, start=registry.today - timedelta(days=30))
        _, reassigned = reassign_family(
            actor=registry.actor,
            membership=old,
            family=registry.family,
            effective_date=registry.today - timedelta(days=10),
        )
        _, new = transfer(registry, reassigned)
        with pytest.raises(IntegrityError), transaction.atomic():
            HouseholdMembership.objects.create(resident=registry.resident, household=registry.first)
        assert (
            HouseholdMembership.objects.filter(resident=registry.resident, valid_to=None).get().pk
            == new.pk
        )
        transaction.set_rollback(True)  # Discard only this isolated proposal experiment.


def test_proposed_unique_open_index_refuses_legacy_conflicts_without_cleanup(registry):
    assign(registry)
    HouseholdMembership.objects.create(resident=registry.resident, household=registry.second)
    with pytest.raises(IntegrityError), transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
            cursor.execute(
                "CREATE UNIQUE INDEX reg01_proposed_unique_open ON "
                "households_householdmembership (resident_id) WHERE valid_to IS NULL"
            )
    assert (
        HouseholdMembership.objects.filter(resident=registry.resident, valid_to=None).count() == 2
    )


def test_deleted_resident_stale_object_is_refused(registry):
    Resident.objects.filter(pk=registry.resident.pk).delete()
    with pytest.raises(HouseholdWorkflowError, match="no longer available"):
        assign(registry)
    assert not HouseholdMembership.objects.filter(resident_id=registry.resident.pk).exists()


def test_end_before_start_preserves_open_segment(registry):
    old = assign(registry)
    with pytest.raises(HouseholdWorkflowError, match="must not precede"):
        end_membership(
            actor=registry.actor, membership=old, effective_date=registry.today - timedelta(days=1)
        )
    old.refresh_from_db()
    assert old.valid_to is None


def test_inconsistent_legacy_family_link_requires_review(registry):
    old = assign(registry)
    HouseholdMembership.objects.filter(pk=old.pk).update(family=registry.foreign_family)
    with pytest.raises(HouseholdWorkflowError, match="historical family"):
        transfer(registry, old)
    old.refresh_from_db()
    assert old.family_id == registry.foreign_family.pk and old.valid_to is None


def test_django_system_checks_with_membership_changes():
    call_command("check")
