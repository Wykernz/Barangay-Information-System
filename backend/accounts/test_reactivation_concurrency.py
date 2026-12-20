"""Concurrent reactivation and shared Redis MFA acceptance."""

from uuid import UUID, uuid4

import pyotp
import pytest
from django.utils import timezone

from accounts.capabilities import Role
from accounts.models import AccountAuthorization, AdministratorMFA, User
from accounts.test_admin_http import login_account
from accounts.test_credential_concurrency import concurrent
from accounts.test_mfa_concurrency import (
    committed_administrator,
    environment,
    redis_limits,
)
from accounts.test_mfa_http import VERIFY, post
from audit.models import AuditEvent

__all__ = [
    "committed_administrator",
    "environment",
    "redis_limits",
]


pytestmark = pytest.mark.django_db


@pytest.fixture
def _django_db_helper(django_db_setup, django_db_blocker):
    """Use committed records without TestCase wrapping or flushing."""
    from django.db import connection

    with django_db_blocker.unblock():
        assert connection.vendor == "postgresql"
        assert connection.get_autocommit()
        assert connection.settings_dict["HOST"] == "127.0.0.1"
        assert str(connection.settings_dict["PORT"]) not in {
            "5432",
            "55432",
        }

        with connection.cursor() as cursor:
            cursor.execute("SELECT current_database()")
            assert cursor.fetchone()[0] == "test_bims_test_base"

        yield


def test_reactivation_database_initialized():
    from django.db import connection

    assert connection.get_autocommit()

    with connection.cursor() as cursor:
        cursor.execute("SELECT current_database()")
        assert cursor.fetchone()[0] == "test_bims_test_base"


def clone(client):
    from django.test import Client

    result = Client(
        enforce_csrf_checks=True,
        REMOTE_ADDR=client.defaults["REMOTE_ADDR"],
    )
    result.cookies = client.cookies.copy()
    return result


@pytest.fixture
def reviewed_accounts(
    _django_db_helper,
    committed_administrator,
    monkeypatch,
):

    state, secret = committed_administrator

    credential = AdministratorMFA.objects.get(authorization=state)
    clock = [(credential.last_accepted_step + 1) * 30]

    monkeypatch.setattr("accounts.mfa.time", lambda: clock[0])

    totp = pyotp.TOTP(secret)
    issuer = login_account(state.account)

    # Unique synthetic IPv6 address within the documentation range.
    value = uuid4().hex
    synthetic_ip = "2001:db8:" + ":".join(value[index : index + 4] for index in range(0, 24, 4))

    issuer.defaults["REMOTE_ADDR"] = synthetic_ip

    assert post(issuer, VERIFY, {"code": totp.at(clock[0])}).status_code == 200

    clock[0] += 30

    targets = []

    try:
        for _ in range(2):
            user = User.objects.create_user(
                username=f"synthetic-reactivation-{uuid4().hex}",
                password="Synthetic-Old-Credential-2026!",
                is_active=False,
            )

            AccountAuthorization.objects.create(
                account=user,
                role=Role.BARANGAY_STAFF,
                inactive_reason="deactivated",
                inactive_since=timezone.now(),
            )

            targets.append(user)

        yield issuer, state, targets, totp, clock

    finally:
        User.objects.filter(pk__in=[user.pk for user in targets]).update(is_active=False)


def endpoint(user):
    return f"/api/v1/administration/accounts/{user.pk}/reactivate/"


def payload(totp, clock):
    return {
        "reason": "Identity and eligibility reviewed for return to duty.",
        "code": totp.at(clock[0]),
        "review_confirmed": True,
    }


def success_count(user):
    return AuditEvent.objects.filter(
        action="accounts.admin.reactivate",
        target_id=UUID(int=user.pk),
        metadata__outcome="success",
    ).count()


def denial_count(user, category=None):
    events = AuditEvent.objects.filter(
        action="accounts.admin.reactivate_denied",
        target_id=UUID(int=user.pk),
    )
    if category is not None:
        events = events.filter(metadata__category=category)
    return events.count()


def assert_reactivated(user, response):
    user.refresh_from_db()

    state = AccountAuthorization.objects.get(account=user)

    assert user.is_active
    assert user.password_change_required
    assert user.check_password(response.json()["temporary_password"])
    assert state.inactive_reason is None
    assert state.inactive_since is None
    assert not state.initial_activation_pending
    assert success_count(user) == 1


def test_simultaneous_reactivation_same_account(reviewed_accounts):
    issuer, _, targets, totp, clock = reviewed_accounts
    target = targets[0]

    data = payload(totp, clock)
    revision = target.authorization_state.revision

    first, second = concurrent(
        lambda: post(clone(issuer), endpoint(target), data),
        lambda: post(clone(issuer), endpoint(target), data),
    )

    assert sorted([first.status_code, second.status_code]) == [200, 403]

    winner = first if first.status_code == 200 else second
    loser = second if first.status_code == 200 else first

    assert "temporary_password" not in loser.json()
    assert_reactivated(target, winner)

    assert AccountAuthorization.objects.get(account=target).revision == revision + 1
    assert denial_count(target, "target_ineligible") == 1


def test_same_code_cannot_reactivate_two_accounts(reviewed_accounts):
    issuer, _, targets, totp, clock = reviewed_accounts
    first_target, second_target = targets

    data = payload(totp, clock)

    first, second = concurrent(
        lambda: post(clone(issuer), endpoint(first_target), data),
        lambda: post(clone(issuer), endpoint(second_target), data),
    )

    assert sorted([first.status_code, second.status_code]) == [200, 403]

    for user, response in zip(targets, [first, second], strict=True):
        if response.status_code == 200:
            assert_reactivated(user, response)
            assert denial_count(user) == 0
        else:
            user.refresh_from_db()
            assert not user.is_active
            assert not user.password_change_required
            assert success_count(user) == 0
            assert "temporary_password" not in response.json()
            assert denial_count(user, "mfa_rejected") == 1


def test_reactivation_racing_deactivation(reviewed_accounts):
    issuer, _, targets, totp, clock = reviewed_accounts
    target = targets[0]

    state = target.authorization_state

    target.is_active = True
    target.save(update_fields=["is_active"])

    state.inactive_reason = None
    state.inactive_since = None
    state.save(update_fields=["inactive_reason", "inactive_since"])

    revision = state.revision

    reactivated, deactivated = concurrent(
        lambda: post(clone(issuer), endpoint(target), payload(totp, clock)),
        lambda: post(
            clone(issuer),
            f"/api/v1/administration/accounts/{target.pk}/deactivate/",
            {},
        ),
    )

    assert deactivated.status_code == 200
    assert reactivated.status_code in {200, 403}

    target.refresh_from_db()
    state.refresh_from_db()

    if reactivated.status_code == 200:
        assert_reactivated(target, reactivated)
        assert state.revision == revision + 2
        assert denial_count(target) == 0
    else:
        assert not target.is_active
        assert state.inactive_reason == "deactivated"
        assert state.revision == revision + 1
        assert success_count(target) == 0
        assert denial_count(target, "target_ineligible") == 1


@pytest.mark.parametrize("budget", ["mfa_account", "mfa_ip"])
def test_verification_budget_is_shared_with_reactivation(reviewed_accounts, settings, budget):
    issuer, administrator, targets, totp, clock = reviewed_accounts
    target = targets[0]

    assert settings.RATE_LIMITS["BACKEND"] == "redis"

    limits = {
        **settings.RATE_LIMITS["LIMITS"],
        "mfa_account": 20,
        "mfa_ip": 20,
    }
    limits[budget] = 3

    settings.RATE_LIMITS = {
        **settings.RATE_LIMITS,
        "LIMITS": limits,
    }

    challenger = login_account(administrator.account)
    challenger.defaults["REMOTE_ADDR"] = issuer.defaults["REMOTE_ADDR"]

    # The original verified session already consumed one attempt.
    for _ in range(2):
        response = post(challenger, VERIFY, {"code": "invalid"})
        assert response.status_code in {400, 403}

    original_password = target.password
    original_revision = target.authorization_state.revision

    response = post(issuer, endpoint(target), payload(totp, clock))

    assert response.status_code == 429
    assert int(response["Retry-After"]) > 0
    assert "no-store" in response["Cache-Control"]
    assert "temporary_password" not in response.json()

    target.refresh_from_db()

    assert not target.is_active
    assert target.password == original_password
    assert AccountAuthorization.objects.get(account=target).revision == original_revision
    assert success_count(target) == 0
    assert denial_count(target) == 0
