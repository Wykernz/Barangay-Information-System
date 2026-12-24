"""Acceptance tests for hardened administrator MFA sessions."""

import time

import pyotp
import pytest
from cryptography.fernet import Fernet

from accounts.mfa import enroll_administrator, generate_secret
from accounts.models import AdministratorMFA
from accounts.session_security import (
    MFA_CHALLENGE_KEY,
    MFA_CHALLENGE_SECONDS,
    MFA_SESSION_KEY,
    MFA_VERIFIED_SECONDS,
)
from accounts.test_admin_http import login_account
from accounts.test_mfa_http import (
    ACCOUNTS,
    OVERVIEW,
    STATUS,
    VERIFY,
    administrator,
    enrolled,
    environment,
    post,
)

pytestmark = pytest.mark.django_db

__all__ = ["administrator", "enrolled", "environment"]


def verified_client(state, secret):
    client = login_account(state.account)

    response = post(
        client,
        VERIFY,
        {"code": pyotp.TOTP(secret).now()},
    )

    assert response.status_code == 200
    assert client.get(OVERVIEW).status_code == 200

    return client


def assert_administrator_denied(client):
    assert client.get(OVERVIEW).status_code == 403
    assert client.get(ACCOUNTS).status_code == 403
    assert client.get(STATUS).json()["verified"] is False


def test_expired_challenge_rejects_valid_code(enrolled):
    state, secret = enrolled
    client = login_account(state.account)

    session = client.session

    session[MFA_CHALLENGE_KEY] = int(time.time()) - MFA_CHALLENGE_SECONDS - 1

    session.save()

    credential = AdministratorMFA.objects.get(
        authorization=state,
    )

    previous_step = credential.last_accepted_step

    response = post(
        client,
        VERIFY,
        {"code": pyotp.TOTP(secret).now()},
    )

    assert response.status_code == 403

    credential.refresh_from_db()

    assert credential.last_accepted_step == previous_step
    assert_administrator_denied(client)


def test_expired_verified_session_denies_access(enrolled):
    state, secret = enrolled
    client = verified_client(state, secret)

    session = client.session
    binding = session[MFA_SESSION_KEY].copy()

    binding["verified_at"] = int(time.time()) - MFA_VERIFIED_SECONDS - 1

    session[MFA_SESSION_KEY] = binding
    session.save()

    assert_administrator_denied(client)


def test_removed_credential_invalidates_verified_access(enrolled):
    state, secret = enrolled
    client = verified_client(state, secret)

    AdministratorMFA.objects.filter(
        authorization=state,
    ).delete()

    assert_administrator_denied(client)

    assert client.get(STATUS).json()["enrolled"] is False


def test_changed_encryption_key_denies_verified_access(
    enrolled,
    monkeypatch,
):
    state, secret = enrolled
    client = verified_client(state, secret)

    monkeypatch.setenv(
        "BIMS_MFA_ENCRYPTION_KEY",
        Fernet.generate_key().decode("ascii"),
    )

    assert_administrator_denied(client)


def test_missing_encryption_key_denies_verified_access(
    enrolled,
    monkeypatch,
):
    state, secret = enrolled
    client = verified_client(state, secret)

    monkeypatch.delenv(
        "BIMS_MFA_ENCRYPTION_KEY",
        raising=False,
    )

    assert_administrator_denied(client)


def test_successful_verification_consumes_challenge(enrolled):
    state, secret = enrolled
    client = verified_client(state, secret)

    assert MFA_CHALLENGE_KEY not in client.session
    assert MFA_SESSION_KEY in client.session

    response = post(
        client,
        VERIFY,
        {"code": pyotp.TOTP(secret).now()},
    )

    assert response.status_code == 403


def test_stale_enrollment_revision_is_rejected(administrator):
    state = administrator
    revision = state.revision

    state.revision += 1
    state.save(update_fields=["revision"])

    secret = generate_secret()

    assert not enroll_administrator(
        account_id=state.account_id,
        expected_revision=revision,
        secret=secret,
        code=pyotp.TOTP(secret).now(),
    )

    assert not AdministratorMFA.objects.filter(
        authorization=state,
    ).exists()


def test_unusable_password_prevents_enrollment(administrator):
    state = administrator

    state.account.set_unusable_password()
    state.account.save(update_fields=["password"])

    secret = generate_secret()

    assert not enroll_administrator(
        account_id=state.account_id,
        expected_revision=state.revision,
        secret=secret,
        code=pyotp.TOTP(secret).now(),
    )

    assert not AdministratorMFA.objects.filter(
        authorization=state,
    ).exists()
