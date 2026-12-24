"""Committed independent transactions; shared accepted fixture remains unchanged."""

from uuid import UUID, uuid4

import pytest

from accounts.capabilities import Role
from accounts.models import AccountAuthorization, User
from accounts.staff_identities import create_staff_identity
from accounts.test_credential_concurrency import concurrent
from accounts.test_mfa_http import post
from accounts.test_reactivation_concurrency import (
    _django_db_helper,
    clone,
    committed_administrator,
    environment,
    redis_limits,
    reviewed_accounts,
)
from audit.models import AuditEvent

__all__ = [
    "_django_db_helper",
    "committed_administrator",
    "environment",
    "redis_limits",
    "reviewed_accounts",
]
pytestmark = pytest.mark.django_db


@pytest.fixture
def onboarding(reviewed_accounts):
    client, actor, _, _, _ = reviewed_accounts
    user = create_staff_identity(
        actor=actor.account, username=f"synthetic-race-{uuid4().hex}", display_name="Synthetic Race"
    )
    yield client, actor.account, user
    # Retain history within this disposable cluster, no protected-table flush.
    User.objects.filter(pk=user.pk).update(is_active=False)


def endpoint(user):
    return f"/api/v1/administration/accounts/{user.pk}/initial-role/"


def test_role_change_and_issuance_race_respects_target_revision(onboarding):
    client, _, user = onboarding
    assert assign(client, user).status_code == 200
    changed, issued = concurrent(
        lambda: post(
            clone(client),
            f"/api/v1/administration/accounts/{user.pk}/role/",
            {"role": "health_worker", "expected_revision": "2"},
        ),
        lambda: post(
            clone(client), f"/api/v1/administration/accounts/{user.pk}/temporary-password/", {}
        ),
    )
    assert (changed.status_code, issued.status_code) in {(200, 403), (409, 200)}
    user.refresh_from_db()
    assert user.authorization_state.revision == 3
    if changed.status_code == 200:
        assert user.authorization_state.role == Role.HEALTH_WORKER
        assert not user.is_active and not user.authorization_state.initial_activation_pending
    else:
        assert user.authorization_state.role == Role.BARANGAY_STAFF
        assert user.is_active and user.password_change_required


def test_actor_revocation_racing_assignment_revalidates_mfa_inside_lock(onboarding):
    from accounts.admin_services import revoke_account_sessions

    client, actor, user = onboarding
    other = User.objects.create_user(username=f"synthetic-peer-admin-{uuid4().hex}")
    AccountAuthorization.objects.create(account=other, role=Role.SYSTEM_ADMIN)
    assigned, _ = concurrent(
        lambda: assign(clone(client), user),
        lambda: revoke_account_sessions(actor=other, account_id=actor.pk),
    )
    assert assigned.status_code in {200, 401, 403}
    user.refresh_from_db()
    assert user.authorization_state.role == (
        Role.BARANGAY_STAFF if assigned.status_code == 200 else None
    )
    assert client.get("/api/v1/administration/accounts/").status_code == 401
    assert not AuditEvent.objects.filter(
        actor=actor, action="accounts.admin.initial_role_assignment_denied"
    ).exists()


def assign(client, user):
    return post(client, endpoint(user), {"role": "barangay_staff", "expected_revision": "1"})


def test_two_assignments_have_one_success_and_durable_stale_denial(onboarding):
    client, actor, user = onboarding
    results = concurrent(lambda: assign(clone(client), user), lambda: assign(clone(client), user))
    assert sorted(response.status_code for response in results) == [200, 409]
    state = AccountAuthorization.objects.get(account=user)
    assert state.role == Role.BARANGAY_STAFF and state.revision == 2
    assert state.initial_activation_pending
    user.refresh_from_db()
    assert not user.is_active and not user.has_usable_password()
    events = AuditEvent.objects.filter(target_id=UUID(int=user.pk), actor=actor)
    assert events.filter(action="accounts.admin.initial_role_assigned").count() == 1
    denial = events.get(action="accounts.admin.initial_role_assignment_denied")
    assert denial.metadata == {"category": "stale_revision", "target_attribution": "target"}


def test_case_variant_creation_race_reserves_one_identity(onboarding):
    client, _, _ = onboarding
    name = f"synthetic-duplicate-{uuid4().hex}"
    results = concurrent(
        lambda: post(
            clone(client),
            "/api/v1/administration/accounts/",
            {"username": name, "display_name": "Synthetic One"},
        ),
        lambda: post(
            clone(client),
            "/api/v1/administration/accounts/",
            {"username": name.upper(), "display_name": "Synthetic Two"},
        ),
    )
    assert sorted(response.status_code for response in results) == [201, 400]
    assert User.objects.filter(username__iexact=name).count() == 1


@pytest.mark.parametrize("operation", ["temporary-password", "deactivate", "role"])
def test_assignment_racing_followup_preserves_restrictive_order(onboarding, operation):
    client, _, user = onboarding
    payload = {"role": "health_worker", "expected_revision": "1"} if operation == "role" else {}
    assigned, followup = concurrent(
        lambda: assign(clone(client), user),
        lambda: post(
            clone(client), f"/api/v1/administration/accounts/{user.pk}/{operation}/", payload
        ),
    )
    assert assigned.status_code == 200
    assert followup.status_code in ({403, 409} if operation == "role" else {200, 403})
    user.refresh_from_db()
    state = user.authorization_state
    assert state.role == Role.BARANGAY_STAFF
    if user.is_active:
        assert operation == "temporary-password" and followup.status_code == 200
        assert user.password_change_required and not state.initial_activation_pending
    elif state.inactive_reason:
        assert operation == "deactivate" and followup.status_code == 200
        assert not state.initial_activation_pending
    else:
        assert state.initial_activation_pending and not user.has_usable_password()
