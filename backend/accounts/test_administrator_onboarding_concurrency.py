"""Committed administrator onboarding races in isolated acceptance."""

from uuid import UUID, uuid4

import pyotp
import pytest

from accounts.mfa import enroll_administrator, generate_secret
from accounts.models import AccountAuthorization, AdministratorMFA, User
from accounts.test_credential_concurrency import concurrent
from accounts.test_mfa_http import VERIFY, post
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

BASE = "/api/v1/administration/accounts/"
IDENTITY = BASE + "administrator-identity/"
CREATED = "accounts.admin.administrator_identity_created"
CREATE_DENIED = "accounts.admin.administrator_identity_denied"
ISSUED = "accounts.admin.administrator_credentials_issued"
ISSUE_DENIED = "accounts.admin.administrator_credentials_denied"


@pytest.fixture
def race_context(reviewed_accounts, settings):
    settings.BIMS_ADMINISTRATION_ENABLED = True

    client, actor, _, totp, clock = reviewed_accounts
    prefix = f"synthetic-admin-race-{uuid4().hex}"

    try:
        yield client, actor, totp, clock, prefix
    finally:
        User.objects.filter(username__istartswith=prefix).update(
            is_active=False,
        )


def fresh_code(context):
    _, actor, totp, clock, _ = context
    last = AdministratorMFA.objects.get(
        authorization=actor,
    ).last_accepted_step

    # Avoid adjacent-step numeric collisions in synthetic TOTP tests.
    for _ in range(20):
        step = clock[0] // 30
        code = totp.at(clock[0])
        adjacent = {
            totp.at(clock[0] - 30),
            totp.at(clock[0] + 30),
        }
        if step > last and code not in adjacent:
            return code
        clock[0] += 30

    pytest.fail("Unable to select distinct synthetic TOTP.", pytrace=False)


def identity_data(context, suffix):
    return {
        "username": context[4] + suffix,
        "display_name": "Synthetic Administrator",
        "reason": "Approved synthetic administrator appointment.",
        "code": fresh_code(context),
    }


def events(context, action):
    return AuditEvent.objects.filter(
        actor_id=context[1].account_id,
        action=action,
    )


def create_pending(context, suffix="-pending"):
    data = identity_data(context, suffix)

    response = post(context[0], IDENTITY, data)
    assert response.status_code == 201

    user = User.objects.get(username=data["username"])
    context[3][0] += 30
    return user


def enroll_pending(context, user):
    state = AccountAuthorization.objects.get(account=user)
    secret = generate_secret()

    assert enroll_administrator(
        account_id=user.pk,
        expected_revision=state.revision,
        secret=secret,
        code=pyotp.TOTP(secret).at(context[3][0]),
    )

    state.refresh_from_db()
    return state


def issue_endpoint(user):
    return BASE + f"{user.pk}/administrator-credentials/"


def issue_data(context, state):
    return {
        "reason": "Reviewed synthetic administrator credential issuance.",
        "expected_revision": str(state.revision),
        "code": fresh_code(context),
    }


def assert_pending(user):
    user.refresh_from_db()
    state = AccountAuthorization.objects.get(account=user)

    assert not user.is_active
    assert not user.has_usable_password()
    assert not user.password_change_required
    assert state.initial_activation_pending
    assert state.role == "system_admin"
    assert state.provisioning_origin == "administrator_identity"


def test_case_variant_administrator_creation_race(race_context):
    context = race_context
    data = identity_data(context, "-duplicate")

    first, second = concurrent(
        lambda: post(clone(context[0]), IDENTITY, data),
        lambda: post(
            clone(context[0]),
            IDENTITY,
            {**data, "username": data["username"].upper()},
        ),
    )

    assert sorted([first.status_code, second.status_code]) == [201, 400]

    user = User.objects.get(username__iexact=data["username"])
    assert_pending(user)
    assert events(context, CREATED).count() == 1
    assert events(context, CREATE_DENIED).count() == 0


def test_same_code_cannot_create_two_administrators(race_context):
    context = race_context
    data = identity_data(context, "-first")
    other = {**data, "username": context[4] + "-second"}

    first, second = concurrent(
        lambda: post(clone(context[0]), IDENTITY, data),
        lambda: post(clone(context[0]), IDENTITY, other),
    )

    assert sorted([first.status_code, second.status_code]) == [201, 403]
    assert User.objects.filter(username__startswith=context[4]).count() == 1

    user = User.objects.get(username__startswith=context[4])
    assert_pending(user)

    assert events(context, CREATED).count() == 1
    denial = events(context, CREATE_DENIED).get()

    assert denial.metadata == {
        "category": "mfa_rejected",
        "target_attribution": "issuer",
    }
    assert denial.target_id == UUID(int=context[1].account_id)


def test_simultaneous_enrollment_preserves_one_authenticator(race_context):
    context = race_context
    user = create_pending(context)
    state = AccountAuthorization.objects.get(account=user)
    revision = state.revision

    secrets = [generate_secret(), generate_secret()]

    def attempt(secret):
        return enroll_administrator(
            account_id=user.pk,
            expected_revision=revision,
            secret=secret,
            code=pyotp.TOTP(secret).at(context[3][0]),
        )

    results = concurrent(
        lambda: attempt(secrets[0]),
        lambda: attempt(secrets[1]),
    )

    assert sorted(results) == [False, True]
    assert_pending(user)

    state.refresh_from_db()
    assert state.revision == revision + 1

    credential = AdministratorMFA.objects.get(authorization=state)
    assert credential.confirmed_at is not None

    from accounts.mfa import decrypt_secret

    winner = secrets[0] if results[0] else secrets[1]

    if decrypt_secret(state.pk, credential.encrypted_secret) != winner:
        pytest.fail("Incorrect authenticator retained.", pytrace=False)

    assert (
        AuditEvent.objects.filter(
            target_id=UUID(int=user.pk),
            action="accounts.admin.mfa_enrolled",
        ).count()
        == 1
    )


def test_simultaneous_initial_issuance_discloses_only_one_password(race_context):
    context = race_context
    user = create_pending(context)
    state = enroll_pending(context, user)
    revision = state.revision

    mfa_before = (
        AdministratorMFA.objects.filter(
            authorization=state,
        )
        .values()
        .get()
    )

    data = issue_data(context, state)

    first, second = concurrent(
        lambda: post(clone(context[0]), issue_endpoint(user), data),
        lambda: post(clone(context[0]), issue_endpoint(user), data),
    )

    assert sorted([first.status_code, second.status_code]) == [200, 403]

    winner = first if first.status_code == 200 else second
    loser = second if first.status_code == 200 else first

    assert "temporary_password" not in loser.json()
    assert "no-store" in winner["Cache-Control"]

    user.refresh_from_db()
    state.refresh_from_db()

    assert user.is_active
    assert user.password_change_required
    assert user.check_password(winner.json()["temporary_password"])
    assert not state.initial_activation_pending
    assert state.revision == revision + 1

    assert (
        AdministratorMFA.objects.filter(
            authorization=state,
        )
        .values()
        .get()
        == mfa_before
    )

    assert events(context, ISSUED).count() == 1
    assert events(context, ISSUE_DENIED).get().metadata == {
        "category": "target_ineligible",
        "target_attribution": "target",
    }


def test_same_code_cannot_create_identity_and_issue_credentials(race_context):
    context = race_context
    user = create_pending(context)
    state = enroll_pending(context, user)

    data = issue_data(context, state)
    creation = identity_data(context, "-second")
    creation["code"] = data["code"]

    created, issued = concurrent(
        lambda: post(clone(context[0]), IDENTITY, creation),
        lambda: post(clone(context[0]), issue_endpoint(user), data),
    )

    assert (created.status_code, issued.status_code) in {
        (201, 403),
        (403, 200),
    }

    if created.status_code == 201:
        assert_pending(user)
        assert_pending(User.objects.get(username=creation["username"]))
        assert events(context, CREATED).count() == 2
        assert events(context, ISSUED).count() == 0
        assert events(context, ISSUE_DENIED).get().metadata == {
            "category": "mfa_rejected",
            "target_attribution": "target",
        }
        assert "temporary_password" not in issued.json()
    else:
        user.refresh_from_db()
        assert user.is_active and user.password_change_required
        assert user.check_password(issued.json()["temporary_password"])
        assert not User.objects.filter(username=creation["username"]).exists()
        assert events(context, CREATED).count() == 1
        assert events(context, ISSUED).count() == 1
        assert events(context, CREATE_DENIED).get().metadata == {
            "category": "mfa_rejected",
            "target_attribution": "issuer",
        }


def test_issuance_racing_deactivation_never_restores_access(race_context):
    context = race_context
    user = create_pending(context)
    state = enroll_pending(context, user)
    revision = state.revision
    data = issue_data(context, state)

    issued, deactivated = concurrent(
        lambda: post(clone(context[0]), issue_endpoint(user), data),
        lambda: post(
            clone(context[0]),
            BASE + f"{user.pk}/deactivate/",
            {},
        ),
    )

    assert deactivated.status_code == 200
    assert issued.status_code in {200, 403}

    user.refresh_from_db()
    state.refresh_from_db()

    assert not user.is_active
    assert not state.initial_activation_pending
    assert state.inactive_reason == "deactivated"

    if issued.status_code == 200:
        assert state.revision == revision + 2
        assert events(context, ISSUED).count() == 1
    else:
        assert state.revision == revision + 1
        assert not user.has_usable_password()
        assert "temporary_password" not in issued.json()
        assert events(context, ISSUED).count() == 0
        assert events(context, ISSUE_DENIED).get().metadata == {
            "category": "target_ineligible",
            "target_attribution": "target",
        }


@pytest.mark.parametrize("budget", ["mfa_account", "mfa_ip"])
def test_onboarding_operations_share_redis_mfa_budget(
    race_context,
    settings,
    budget,
):
    from accounts.test_admin_http import login_account

    context = race_context
    user = create_pending(context)
    state = enroll_pending(context, user)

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

    challenger = login_account(context[1].account)
    challenger.defaults["REMOTE_ADDR"] = context[0].defaults["REMOTE_ADDR"]

    # Verification and identity creation consumed two attempts.
    assert post(challenger, VERIFY, {"code": "invalid"}).status_code in {
        400,
        403,
    }

    creation = post(
        context[0],
        IDENTITY,
        identity_data(context, "-blocked"),
    )

    issuance = post(
        context[0],
        issue_endpoint(user),
        issue_data(context, state),
    )

    for response in (creation, issuance):
        assert response.status_code == 429
        assert int(response["Retry-After"]) > 0
        assert "no-store" in response["Cache-Control"]
        assert "temporary_password" not in response.json()

    assert_pending(user)
    assert events(context, CREATED).count() == 1
    assert events(context, ISSUED).count() == 0
    assert events(context, CREATE_DENIED).count() == 0
    assert events(context, ISSUE_DENIED).count() == 0
