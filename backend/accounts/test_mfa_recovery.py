"""Dedicated administrator authenticator recovery security tests."""

import pyotp
import pytest
from rest_framework.exceptions import PermissionDenied

from accounts.capabilities import Role
from accounts.mfa import (
    decrypt_secret,
    enroll_administrator,
    generate_secret,
    verify_administrator_code,
)
from accounts.mfa_recovery import (
    MFARecoveryConflict,
    authorize_emergency_recovery,
    complete_authenticator_recovery,
)
from accounts.models import AccountAuthorization, AdministratorMFA, User
from accounts.test_account_reactivation import (
    FIXED_TIME,
    PASSWORD,
    environment,
    issuer,
    login_account,
    payload,
    post,
)
from accounts.test_mfa_http import OVERVIEW, VERIFY
from audit.models import AuditEvent

__all__ = ["environment", "issuer"]

pytestmark = pytest.mark.django_db

REFERENCE = "Synthetic operator identity review reference."
REASON = "Synthetic administrator identity and recovery reviewed."


@pytest.fixture
def recovery_target(issuer):
    user = User.objects.create_user(
        username="synthetic-mfa-recovery-target",
        password=PASSWORD,
    )
    state = AccountAuthorization.objects.create(
        account=user,
        role=Role.SYSTEM_ADMIN,
    )
    secret = generate_secret()

    assert enroll_administrator(
        account_id=user.pk,
        secret=secret,
        code=pyotp.TOTP(secret).at(issuer[3][0] - 30),
    )

    state.refresh_from_db()
    return state, secret


def endpoint(state):
    return (
        f"/api/v1/administration/accounts/"
        f"{state.account_id}/authenticator-recovery/"
    )


def request_recovery(issuer, state, **overrides):
    data = payload(
        issuer,
        expected_revision=str(state.revision),
        **overrides,
    )
    return post(issuer[0], endpoint(state), data)


def credential_for(state):
    return AdministratorMFA.objects.get(authorization=state)


def snapshot(state):
    state.refresh_from_db()
    credential = credential_for(state)
    return (
        state.revision,
        bytes(credential.encrypted_secret),
        credential.confirmed_at,
        credential.last_accepted_step,
        credential.recovery_requested_at,
    )


def authorize(issuer, state):
    response = request_recovery(issuer, state)
    assert response.status_code == 200
    state.refresh_from_db()
    return response


def complete(state, secret, code, **overrides):
    arguments = {
        "account_id": state.account_id,
        "expected_revision": str(state.revision),
        "secret": secret,
        "code": code,
        "operator_reference": REFERENCE,
    }
    arguments.update(overrides)
    return complete_authenticator_recovery(**arguments)


def emergency(state, **overrides):
    arguments = {
        "account_id": state.account_id,
        "expected_revision": str(state.revision),
        "reason": REASON,
        "operator_reference": REFERENCE,
        "review_confirmed": True,
    }
    arguments.update(overrides)
    return authorize_emergency_recovery(**arguments)


def test_normal_recovery_authorization(issuer, recovery_target):
    state, secret = recovery_target
    original = snapshot(state)

    response = authorize(issuer, state)

    assert response.json() == {
        "account_id": state.account_id,
        "authorization_revision": str(original[0] + 1),
        "recovery_pending": True,
    }
    assert "no-store" in response["Cache-Control"]

    credential = credential_for(state)

    assert state.revision == original[0] + 1
    assert credential.recovery_requested_at is not None
    assert credential.confirmed_at is None
    assert credential.last_accepted_step is None
    assert bytes(credential.encrypted_secret) == original[1]

    assert AuditEvent.objects.filter(
        action="accounts.admin.mfa_recovery_authorized",
        actor_id=issuer[1].account_id,
    ).count() == 1

    assert secret not in str(list(AuditEvent.objects.values()))


def test_pending_recovery_invalidates_existing_session(
    issuer, recovery_target
):
    state, secret = recovery_target
    client = login_account(state.account)

    assert post(
        client,
        VERIFY,
        {"code": pyotp.TOTP(secret).at(issuer[3][0])},
    ).status_code == 200

    assert client.get(OVERVIEW).status_code == 200

    authorize(issuer, state)

    assert client.get(OVERVIEW).status_code == 401

    fresh = login_account(state.account)
    issuer[3][0] += 30

    assert post(
        fresh,
        VERIFY,
        {"code": pyotp.TOTP(secret).at(issuer[3][0])},
    ).status_code == 403

    assert fresh.get(OVERVIEW).status_code == 403


def test_pending_recovery_blocks_ordinary_enrollment(
    issuer, recovery_target
):
    state, _ = recovery_target
    authorize(issuer, state)
    before = snapshot(state)

    replacement = generate_secret()

    assert not enroll_administrator(
        account_id=state.account_id,
        secret=replacement,
        code=pyotp.TOTP(replacement).at(issuer[3][0]),
        expected_revision=state.revision,
    )

    assert snapshot(state) == before


def test_self_recovery_denied(issuer):
    state = issuer[1]
    before = snapshot(state)

    assert request_recovery(
        issuer, state
    ).status_code == 403

    assert snapshot(state) == before


def test_unverified_administrator_denied(issuer, recovery_target):
    state, _ = recovery_target
    before = snapshot(state)

    client = login_account(issuer[1].account)

    response = post(
        client,
        endpoint(state),
        payload(issuer, expected_revision=str(state.revision)),
    )

    assert response.status_code == 403
    assert snapshot(state) == before


def test_recovery_requires_csrf(issuer, recovery_target):
    state, _ = recovery_target
    before = snapshot(state)

    response = post(
        issuer[0],
        endpoint(state),
        payload(issuer, expected_revision=str(state.revision)),
        csrf=False,
    )

    assert response.status_code == 403
    assert snapshot(state) == before


def test_stale_revision_denied(issuer, recovery_target):
    state, _ = recovery_target
    before = snapshot(state)

    response = post(
        issuer[0],
        endpoint(state),
        payload(
            issuer,
            expected_revision=str(state.revision - 1),
        ),
    )

    assert response.status_code == 409
    assert snapshot(state) == before


@pytest.mark.parametrize(
    "overrides",
    [
        {"review_confirmed": False},
        {"reason": "short"},
        {"code": "invalid"},
        {"unexpected": True},
    ],
)
def test_invalid_request_denied(
    issuer, recovery_target, overrides
):
    state, _ = recovery_target
    before = snapshot(state)

    assert request_recovery(
        issuer, state, **overrides
    ).status_code == 400

    assert snapshot(state) == before


def test_replayed_issuer_code_denied(issuer, recovery_target):
    state, _ = recovery_target
    before = snapshot(state)

    code = issuer[2].at(FIXED_TIME)

    assert request_recovery(
        issuer, state, code=code
    ).status_code == 403

    assert snapshot(state) == before


def test_duplicate_recovery_denied(issuer, recovery_target):
    state, _ = recovery_target
    authorize(issuer, state)
    before = snapshot(state)

    issuer[3][0] += 30

    assert request_recovery(
        issuer, state
    ).status_code == 409

    assert snapshot(state) == before


def test_replacement_requires_prior_authorization(
    issuer, recovery_target
):
    state, _ = recovery_target
    before = snapshot(state)
    replacement = generate_secret()

    with pytest.raises(MFARecoveryConflict):
        complete(
            state,
            replacement,
            pyotp.TOTP(replacement).at(issuer[3][0]),
        )

    assert snapshot(state) == before


def test_previous_secret_cannot_be_reused(
    issuer, recovery_target
):
    state, secret = recovery_target
    authorize(issuer, state)
    before = snapshot(state)

    with pytest.raises(PermissionDenied):
        complete(
            state,
            secret,
            pyotp.TOTP(secret).at(issuer[3][0]),
        )

    assert snapshot(state) == before


def test_invalid_replacement_code_denied(
    issuer, recovery_target
):
    state, _ = recovery_target
    authorize(issuer, state)
    before = snapshot(state)

    replacement = generate_secret()
    totp = pyotp.TOTP(replacement)

    valid = {
        totp.at(issuer[3][0] + offset)
        for offset in (-30, 0, 30)
    }

    incorrect = next(
        f"{value:06d}"
        for value in range(10)
        if f"{value:06d}" not in valid
    )

    with pytest.raises(PermissionDenied):
        complete(state, replacement, incorrect)

    assert snapshot(state) == before


def test_replacement_success_and_replay_protection(
    issuer, recovery_target
):
    state, previous = recovery_target
    authorize(issuer, state)

    pending_revision = state.revision
    replacement = generate_secret()
    totp = pyotp.TOTP(replacement)
    confirmation = totp.at(issuer[3][0])

    result = complete(state, replacement, confirmation)

    state.refresh_from_db()
    credential = credential_for(state)

    assert result == {
        "account_id": state.account_id,
        "authorization_revision": str(pending_revision + 1),
        "recovery_pending": False,
    }

    assert state.revision == pending_revision + 1
    assert credential.recovery_requested_at is None
    assert credential.confirmed_at is not None
    assert credential.last_accepted_step is not None

    assert decrypt_secret(
        state.pk, credential.encrypted_secret
    ) == replacement

    assert not verify_administrator_code(
        account_id=state.account_id,
        revision=state.revision,
        code=confirmation,
    )

    issuer[3][0] += 30

    fresh = login_account(state.account)

    assert post(
        fresh,
        VERIFY,
        {"code": totp.at(issuer[3][0])},
    ).status_code == 200

    assert fresh.get(OVERVIEW).status_code == 200

    assert AuditEvent.objects.filter(
        action="accounts.admin.mfa_recovery_completed",
    ).count() == 1

    audit = str(list(AuditEvent.objects.values()))
    assert replacement not in audit
    assert previous not in audit


def test_emergency_denied_when_another_admin_is_ready(
    issuer, recovery_target
):
    state, _ = recovery_target
    before = snapshot(state)

    with pytest.raises(PermissionDenied):
        emergency(state)

    assert snapshot(state) == before


def test_emergency_requires_explicit_review(issuer):
    state = issuer[1]
    before = snapshot(state)

    with pytest.raises(PermissionDenied):
        emergency(state, review_confirmed=False)

    assert snapshot(state) == before


def test_emergency_recovery_for_only_ready_admin(issuer):
    state = issuer[1]
    before = snapshot(state)

    result = emergency(state)

    state.refresh_from_db()
    credential = credential_for(state)

    assert result["recovery_pending"] is True
    assert state.revision == before[0] + 1
    assert credential.recovery_requested_at is not None
    assert credential.confirmed_at is None
    assert credential.last_accepted_step is None

    assert issuer[0].get(OVERVIEW).status_code == 401

    assert AuditEvent.objects.filter(
        action="accounts.admin.mfa_emergency_recovery_authorized",
    ).count() == 1


def test_authorization_audit_failure_rolls_back(
    issuer, recovery_target, monkeypatch
):
    state, _ = recovery_target
    before = snapshot(state)
    issuer_before = snapshot(issuer[1])

    def unavailable(**kwargs):
        raise RuntimeError("Synthetic audit failure.")

    monkeypatch.setattr(
        "accounts.mfa_recovery.record_event",
        unavailable,
    )

    with pytest.raises(RuntimeError, match="Synthetic audit failure"):
        request_recovery(issuer, state)

    assert snapshot(state) == before
    assert snapshot(issuer[1]) == issuer_before


def test_completion_audit_failure_rolls_back(
    issuer, recovery_target, monkeypatch
):
    state, _ = recovery_target
    authorize(issuer, state)
    before = snapshot(state)

    def unavailable(**kwargs):
        raise RuntimeError("Synthetic audit failure.")

    monkeypatch.setattr(
        "accounts.mfa_recovery.record_event",
        unavailable,
    )

    replacement = generate_secret()

    with pytest.raises(RuntimeError, match="Synthetic audit failure"):
        complete(
            state,
            replacement,
            pyotp.TOTP(replacement).at(issuer[3][0]),
        )

    assert snapshot(state) == before
