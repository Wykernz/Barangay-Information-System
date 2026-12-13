"""Real independent PostgreSQL connections and observable lock barriers.

Committed synthetic fixtures are explicitly cleaned up. TransactionTestCase's
TRUNCATE teardown is incompatible with the existing protected GIS tables.
"""

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from queue import Queue
from threading import Barrier, Event
from time import monotonic

import pytest
from django.db import connection, connections, transaction
from rest_framework.test import APIClient

from audit.models import AuditEvent
from profiling.models import Resident

from .models import Family, Household, HouseholdMembership
from .serializers import MembershipAssignmentSerializer
from .services import HouseholdWorkflowError, end_membership, reassign_family
from .test_membership_integrity import assign, make_registry, transfer


@pytest.fixture
def committed_registry(django_db_setup, django_db_blocker):
    with django_db_blocker.unblock():
        assert connection.vendor == "postgresql"
        assert str(connection.settings_dict["PORT"]) not in {"5432", "55432"}
        with connection.cursor() as cursor:
            cursor.execute("SELECT current_database()")
            assert cursor.fetchone()[0].startswith("test_")
        registry = make_registry()
        try:
            yield registry
        finally:
            memberships = HouseholdMembership.objects.filter(resident=registry.resident)
            targets = [
                registry.form.pk,
                registry.resident.pk,
                registry.first.pk,
                registry.second.pk,
                registry.family.pk,
                registry.other_family.pk,
                registry.foreign_family.pk,
                *memberships.values_list("pk", flat=True),
            ]
            memberships.delete()
            Family.objects.filter(household_id__in=[registry.first.pk, registry.second.pk]).delete()
            Household.objects.filter(pk__in=[registry.first.pk, registry.second.pk]).delete()
            registry.resident.delete()
            registry.form.delete()
            AuditEvent.objects.filter(target_id__in=targets).delete()
            registry.actor.delete()


def serialized_pair(registry, first, second, *, model=Resident, pk=None):
    """Hold a real row lock, rendezvous, prove the contender waits, then commit."""
    barrier = Barrier(2)
    release = Event()
    pids = Queue()

    def worker(is_holder):
        connections.close_all()
        try:
            with connection.cursor() as cursor:
                cursor.execute("SET lock_timeout = '10s'")
                cursor.execute("SET statement_timeout = '15s'")
                cursor.execute("SELECT pg_backend_pid()")
                pids.put((is_holder, cursor.fetchone()[0]))
            if is_holder:
                with transaction.atomic():
                    model.objects.select_for_update().get(pk=pk or registry.resident.pk)
                    result = first()
                    barrier.wait(timeout=10)
                    if not release.wait(timeout=10):
                        raise AssertionError("Test lock-release barrier timed out")
                return result
            barrier.wait(timeout=10)
            try:
                return second()
            except HouseholdWorkflowError as error:
                return ("rejected", str(error))
        except BaseException:
            barrier.abort()
            raise
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=2) as pool:
        holder = pool.submit(worker, True)
        contender = pool.submit(worker, False)
        try:
            backend_pids = dict([pids.get(timeout=10), pids.get(timeout=10)])
            assert backend_pids[True] != backend_pids[False]
            deadline = monotonic() + 8
            while monotonic() < deadline:
                if holder.done():
                    holder.result()  # Surface a failed setup without hiding the exception.
                with connection.cursor() as cursor:
                    cursor.execute(
                        "SELECT pg_blocking_pids(a.pid), a.query, EXISTS ("
                        "SELECT 1 FROM pg_locks l WHERE l.pid = a.pid "
                        "AND l.relation = %s::regclass AND l.mode = 'RowShareLock') "
                        "FROM pg_stat_activity a WHERE a.pid = %s",
                        [model._meta.db_table, backend_pids[False]],
                    )
                    row = cursor.fetchone()
                if row and backend_pids[True] in row[0]:
                    # This proves the expected stable-parent/participant lock is
                    # actually used; a sleep or mocked select_for_update cannot pass.
                    assert f'"{model._meta.db_table}"' in row[1]
                    # Long activity-query text is truncated before FOR UPDATE.
                    assert row[2], "Contender has no SELECT FOR UPDATE relation lock"
                    break
                assert not contender.done(), "Contender bypassed the required database lock"
                release.wait(0.01)  # Bounded observation poll, not a timing-based assertion.
            else:
                raise AssertionError("PostgreSQL did not report the expected blocking lock")
        finally:
            release.set()
        return holder.result(timeout=15), contender.result(timeout=15)


@pytest.mark.parametrize("future", [False, True])
def test_competing_assignments_have_one_open_winner(committed_registry, future):
    r = committed_registry
    _, result = serialized_pair(
        r,
        lambda: assign(r, start=r.today + timedelta(days=30) if future else r.today),
        lambda: assign(r, start=r.today - timedelta(days=1), household=r.second),
    )
    assert result[0] == "rejected"
    assert HouseholdMembership.objects.filter(resident=r.resident, valid_to=None).count() == 1


def test_assignment_waits_for_transfer_and_sees_future_open_successor(committed_registry):
    r = committed_registry
    old = assign(r, start=r.today - timedelta(days=30))
    _, result = serialized_pair(
        r,
        lambda: transfer(r, old, start=r.today + timedelta(days=30)),
        lambda: assign(r, household=r.first, start=r.today),
    )
    assert result[0] == "rejected"
    assert HouseholdMembership.objects.filter(resident=r.resident).count() == 2
    assert HouseholdMembership.objects.filter(resident=r.resident, valid_to=None).count() == 1


def test_family_reassignment_waits_for_transfer_and_rejects_closed_segment(committed_registry):
    r = committed_registry
    old = assign(r, start=r.today - timedelta(days=30))
    _, result = serialized_pair(
        r,
        lambda: transfer(r, old),
        lambda: reassign_family(
            actor=r.actor, membership=old, family=r.family, effective_date=r.today
        ),
    )
    assert result[0] == "rejected"
    assert HouseholdMembership.objects.filter(resident=r.resident).count() == 2


def test_transfer_waits_for_end_and_does_not_reopen_old_membership(committed_registry):
    r = committed_registry
    old = assign(r, start=r.today - timedelta(days=30))
    _, result = serialized_pair(
        r,
        lambda: end_membership(actor=r.actor, membership=old, effective_date=r.today),
        lambda: transfer(r, old),
    )
    assert result[0] == "rejected"
    assert not HouseholdMembership.objects.filter(resident=r.resident, valid_to=None).exists()


def test_end_waits_for_family_reassignment_without_rewriting_history(committed_registry):
    r = committed_registry
    old = assign(r, start=r.today - timedelta(days=30))
    _, result = serialized_pair(
        r,
        lambda: reassign_family(
            actor=r.actor, membership=old, family=r.family, effective_date=r.today
        ),
        lambda: end_membership(actor=r.actor, membership=old, effective_date=r.today),
    )
    assert result[0] == "rejected"
    old.refresh_from_db()
    assert old.valid_to == r.today - timedelta(days=1)


def test_direct_period_patch_uses_parent_first_and_revalidates_closed_state(committed_registry):
    r = committed_registry
    old = assign(r, start=r.today - timedelta(days=30))

    def patch_old_period():
        client = APIClient()
        client.force_authenticate(r.actor)
        return client.patch(
            f"/api/v1/household-memberships/{old.pk}/", {"valid_to": r.today.isoformat()}
        ).status_code

    _, status = serialized_pair(r, lambda: transfer(r, old), patch_old_period)
    assert status == 400
    old.refresh_from_db()
    assert old.valid_to == r.today - timedelta(days=1)


@pytest.mark.parametrize("participant", ["resident", "household", "family"])
def test_stale_admission_waits_for_and_rechecks_participant(committed_registry, participant):
    from .services import assign_resident

    r = committed_registry
    serializer = MembershipAssignmentSerializer(
        data={
            "resident": str(r.resident.pk),
            "family": str(r.family.pk),
            "effective_date": r.today.isoformat(),
            "relationship": "Member",
        }
    )
    assert serializer.is_valid(), serializer.errors
    if participant == "resident":
        model, target, update = Resident, r.resident, {"is_archived": True}
    elif participant == "household":
        model, target, update = Household, r.first, {"is_active": False}
    else:
        model, target, update = Family, r.family, {"is_active": False}
    _, result = serialized_pair(
        r,
        lambda: model.objects.filter(pk=target.pk).update(**update),
        lambda: assign_resident(actor=r.actor, household=r.first, **serializer.validated_data),
        model=model,
        pk=target.pk,
    )
    assert result[0] == "rejected"
    assert not HouseholdMembership.objects.filter(resident=r.resident).exists()
