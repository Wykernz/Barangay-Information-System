"""Isolated administrator MFA recovery concurrency acceptance."""

from uuid import UUID, uuid4

import pyotp
import pytest
from rest_framework.exceptions import APIException

from accounts.capabilities import Role
from accounts.mfa import (
    decrypt_secret,
    enroll_administrator,
    generate_secret,
)
from accounts.mfa_recovery import (
    authorize_emergency_recovery,
    complete_authenticator_recovery,
)
from accounts.models import AccountAuthorization, AdministratorMFA, User
from accounts.test_admin_http import login_account
from accounts.test_credential_concurrency import concurrent
from accounts.test_mfa_concurrency import (
    committed_administrator,
    environment,
    redis_limits,
)
from accounts.test_mfa_http import OVERVIEW, VERIFY, post
from accounts.test_reactivation_concurrency import (
    _django_db_helper,
    clone,
)
from audit.models import AuditEvent

__all__ = [
    "_django_db_helper",
    "committed_administrator",
    "environment",
    "redis_limits",
]

pytestmark = pytest.mark.django_db

REASON = "Synthetic administrator recovery reviewed."
REFERENCE = "Synthetic trusted operator identity review."
PASSWORD = "Synthetic-HTTP-password-2026!"


@pytest.fixture
def recovery_accounts(
    _django_db_helper,
    committed_administrator,
    monkeypatch,
):
    actor, secret = committed_administrator

    credential = AdministratorMFA.objects.get(
        authorization=actor,
    )

    clock = [(credential.last_accepted_step + 1) * 30]

    monkeypatch.setattr(
        "accounts.mfa.time",
        lambda: clock[0],
    )

    totp = pyotp.TOTP(secret)
    client = login_account(actor.account)

    value = uuid4().hex

    client.defaults["REMOTE_ADDR"] = (
        "2001:db8:"
        + ":".join(
            value[index:index + 4]
            for index in range(0, 24, 4)
        )
    )

    assert post(
        client,
        VERIFY,
        {"code": totp.at(clock[0])},
    ).status_code == 200

    clock[0] += 30

    targets = []
    users = []

    try:
        for _ in range(2):
            user = User.objects.create_user(
                username=f"synthetic-recovery-race-{uuid4().hex}",
                password=PASSWORD,
            )

            users.append(user)

            state = AccountAuthorization.objects.create(
                account=user,
                role=Role.SYSTEM_ADMIN,
            )

            target_secret = generate_secret()

            assert enroll_administrator(
                account_id=user.pk,
                secret=target_secret,
                code=pyotp.TOTP(target_secret).at(clock[0] - 30),
            )

            state.refresh_from_db()

            targets.append((state, target_secret))

        yield client, actor, targets, totp, clock

    finally:
        from django.contrib.sessions.models import Session

        ids = [user.pk for user in users]

        session_keys = [
            session.session_key
            for session in Session.objects.all().iterator()
            if session.get_decoded().get("_auth_user_id")
            in {str(pk) for pk in ids}
        ]

        Session.objects.filter(
            session_key__in=session_keys,
        ).delete()

        AuditEvent.objects.filter(
            target_id__in=[UUID(int=pk) for pk in ids],
        ).delete()

        AuditEvent.objects.filter(actor_id__in=ids).delete()

        AccountAuthorization.objects.filter(
            account_id__in=ids,
        ).delete()

        User.objects.filter(pk__in=ids).delete()


def endpoint(state):
    return (
        f"/api/v1/administration/accounts/"
        f"{state.account_id}/authenticator-recovery/"
    )


def payload(state, totp, clock):
    return {
        "expected_revision": str(state.revision),
        "reason": REASON,
        "code": totp.at(clock[0]),
        "review_confirmed": True,
    }


def audit_count(state, action):
    return AuditEvent.objects.filter(
        target_id=UUID(int=state.account_id),
        action=action,
    ).count()


def assert_pending(state, original_revision):
    state.refresh_from_db()

    credential = AdministratorMFA.objects.get(
        authorization=state,
    )

    assert state.revision == original_revision + 1
    assert credential.recovery_requested_at is not None
    assert credential.confirmed_at is None
    assert credential.last_accepted_step is None

    assert audit_count(
        state,
        "accounts.admin.mfa_recovery_authorized",
    ) == 1


def service_result(operation):
    try:
        return 200, operation()
    except APIException as error:
        return error.status_code, None


def test_simultaneous_authorization_same_target(recovery_accounts):
    client, _, targets, totp, clock = recovery_accounts
    state, _ = targets[0]

    revision = state.revision
    data = payload(state, totp, clock)

    first, second = concurrent(
        lambda: post(clone(client), endpoint(state), data),
        lambda: post(clone(client), endpoint(state), data),
    )

    assert sorted(
        [first.status_code, second.status_code]
    ) == [200, 409]

    assert_pending(state, revision)


def test_same_code_cannot_recover_two_targets(recovery_accounts):
    client, _, targets, totp, clock = recovery_accounts

    first_state, _ = targets[0]
    second_state, _ = targets[1]

    revisions = [
        first_state.revision,
        second_state.revision,
    ]

    first_data = payload(first_state, totp, clock)
    second_data = payload(second_state, totp, clock)

    responses = concurrent(
        lambda: post(
            clone(client),
            endpoint(first_state),
            first_data,
        ),
        lambda: post(
            clone(client),
            endpoint(second_state),
            second_data,
        ),
    )

    assert sorted(
        response.status_code for response in responses
    ) == [200, 403]

    for target, revision, response in zip(
        targets, revisions, responses, strict=True
    ):
        state, _ = target

        if response.status_code == 200:
            assert_pending(state, revision)
        else:
            state.refresh_from_db()

            credential = AdministratorMFA.objects.get(
                authorization=state,
            )

            assert state.revision == revision
            assert credential.recovery_requested_at is None
            assert credential.confirmed_at is not None

            assert audit_count(
                state,
                "accounts.admin.mfa_recovery_authorized",
            ) == 0


def test_simultaneous_replacement_enrollment(recovery_accounts):
    client, _, targets, totp, clock = recovery_accounts
    state, previous_secret = targets[0]

    response = post(
        client,
        endpoint(state),
        payload(state, totp, clock),
    )

    assert response.status_code == 200

    state.refresh_from_db()
    revision = state.revision

    secrets = [generate_secret(), generate_secret()]

    assert secrets[0] != secrets[1]

    def replace(secret):
        return service_result(
            lambda: complete_authenticator_recovery(
                account_id=state.account_id,
                expected_revision=str(revision),
                secret=secret,
                code=pyotp.TOTP(secret).at(clock[0]),
                operator_reference=REFERENCE,
            )
        )

    results = concurrent(
        lambda: replace(secrets[0]),
        lambda: replace(secrets[1]),
    )

    assert sorted(result[0] for result in results) == [200, 409]

    winner = 0 if results[0][0] == 200 else 1

    state.refresh_from_db()

    credential = AdministratorMFA.objects.get(
        authorization=state,
    )

    assert state.revision == revision + 1
    assert credential.recovery_requested_at is None
    assert credential.confirmed_at is not None
    assert credential.last_accepted_step is not None

    stored = decrypt_secret(
        state.pk,
        credential.encrypted_secret,
    )

    assert stored == secrets[winner]
    assert stored != previous_secret

    assert audit_count(
        state,
        "accounts.admin.mfa_recovery_completed",
    ) == 1


def test_recovery_racing_target_verification(recovery_accounts):
    client, _, targets, totp, clock = recovery_accounts
    state, secret = targets[0]

    target_client = login_account(state.account)

    target_client.defaults["REMOTE_ADDR"] = (
        client.defaults["REMOTE_ADDR"]
    )

    revision = state.revision
    data = payload(state, totp, clock)

    recovery, verification = concurrent(
        lambda: post(clone(client), endpoint(state), data),
        lambda: post(
            target_client,
            VERIFY,
            {"code": pyotp.TOTP(secret).at(clock[0])},
        ),
    )

    assert recovery.status_code == 200
    assert verification.status_code in {200, 401, 403}

    assert_pending(state, revision)

    assert target_client.get(OVERVIEW).status_code in {
        401, 403,
    }


def test_normal_recovery_racing_emergency(recovery_accounts):
    client, _, targets, totp, clock = recovery_accounts
    state, _ = targets[0]

    revision = state.revision
    data = payload(state, totp, clock)

    def emergency():
        return service_result(
            lambda: authorize_emergency_recovery(
                account_id=state.account_id,
                expected_revision=str(revision),
                reason=REASON,
                operator_reference=REFERENCE,
                review_confirmed=True,
            )
        )

    normal, alternative = concurrent(
        lambda: post(clone(client), endpoint(state), data),
        emergency,
    )

    assert normal.status_code == 200
    assert alternative[0] in {403, 409}

    assert_pending(state, revision)

    assert audit_count(
        state,
        "accounts.admin.mfa_emergency_recovery_authorized",
    ) == 0
