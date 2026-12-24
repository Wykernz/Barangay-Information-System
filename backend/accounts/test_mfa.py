"""Synthetic administrator MFA security tests."""

import pyotp
import pytest
from cryptography.fernet import Fernet

from accounts.capabilities import Role
from accounts.mfa import (
    MFAUnavailable,
    decrypt_secret,
    encrypt_secret,
    enroll_administrator,
    generate_secret,
    verify_administrator_code,
)
from accounts.models import AccountAuthorization, AdministratorMFA

pytestmark = pytest.mark.django_db

FIXED_TIME = 1800000000


@pytest.fixture(autouse=True)
def mfa_environment(monkeypatch):
    monkeypatch.setenv(
        "BIMS_MFA_ENCRYPTION_KEY",
        Fernet.generate_key().decode("ascii"),
    )
    monkeypatch.setattr(
        "accounts.mfa.time",
        lambda: FIXED_TIME,
    )


@pytest.fixture
def administrator(django_user_model):
    user = django_user_model.objects.create_user(
        username="synthetic-mfa-admin",
        password="Synthetic-MFA-password-2026!",
    )

    return AccountAuthorization.objects.create(
        account=user,
        role=Role.SYSTEM_ADMIN,
    )


@pytest.fixture
def enrolled(administrator):
    secret = generate_secret()
    totp = pyotp.TOTP(secret)

    assert enroll_administrator(
        account_id=administrator.account_id,
        secret=secret,
        code=totp.at(FIXED_TIME - 30),
    )

    administrator.refresh_from_db()

    return administrator, secret


def verify(state, code):
    return verify_administrator_code(
        account_id=state.account_id,
        revision=state.revision,
        code=code,
    )


def test_secret_encryption_roundtrip(administrator):
    secret = generate_secret()
    encrypted = encrypt_secret(administrator.pk, secret)

    assert secret.encode("ascii") not in encrypted
    assert decrypt_secret(administrator.pk, encrypted) == secret


def test_encrypted_secret_cannot_be_substituted(administrator):
    encrypted = encrypt_secret(
        administrator.pk,
        generate_secret(),
    )

    with pytest.raises(MFAUnavailable):
        decrypt_secret(administrator.pk + 1, encrypted)


def test_missing_encryption_key_fails_closed(monkeypatch, administrator):
    monkeypatch.delenv("BIMS_MFA_ENCRYPTION_KEY")

    with pytest.raises(MFAUnavailable):
        encrypt_secret(administrator.pk, generate_secret())


def test_invalid_encryption_key_fails_closed(monkeypatch, administrator):
    monkeypatch.setenv("BIMS_MFA_ENCRYPTION_KEY", "invalid-key")

    with pytest.raises(MFAUnavailable):
        encrypt_secret(administrator.pk, generate_secret())


def test_enrollment_requires_correct_code(administrator):
    secret = generate_secret()
    totp = pyotp.TOTP(secret)

    valid_codes = {totp.at(FIXED_TIME + offset) for offset in (-30, 0, 30)}

    incorrect = next(f"{value:06d}" for value in range(10) if f"{value:06d}" not in valid_codes)

    assert not enroll_administrator(
        account_id=administrator.account_id,
        secret=secret,
        code=incorrect,
    )

    assert not AdministratorMFA.objects.filter(
        authorization=administrator,
    ).exists()


def test_enrollment_invalidates_previous_revision(enrolled):
    state, _ = enrolled

    assert state.revision == 2


def test_existing_credential_cannot_be_replaced(enrolled):
    state, _ = enrolled
    replacement = generate_secret()

    assert not enroll_administrator(
        account_id=state.account_id,
        secret=replacement,
        code=pyotp.TOTP(replacement).at(FIXED_TIME),
    )


def test_valid_code_accepted(enrolled):
    state, secret = enrolled

    assert verify(
        state,
        pyotp.TOTP(secret).at(FIXED_TIME),
    )


def test_code_replay_rejected(enrolled):
    state, secret = enrolled
    code = pyotp.TOTP(secret).at(FIXED_TIME)

    assert verify(state, code)
    assert not verify(state, code)


def test_stale_revision_rejected(enrolled):
    state, secret = enrolled

    assert not verify_administrator_code(
        account_id=state.account_id,
        revision=state.revision - 1,
        code=pyotp.TOTP(secret).at(FIXED_TIME),
    )


def test_deactivated_account_rejected(enrolled):
    state, secret = enrolled

    state.account.is_active = False
    state.account.save(update_fields=["is_active"])

    assert not verify(
        state,
        pyotp.TOTP(secret).at(FIXED_TIME),
    )


def test_non_administrator_rejected(enrolled):
    state, secret = enrolled

    state.role = Role.BARANGAY_STAFF
    state.save(update_fields=["role"])

    assert not verify(
        state,
        pyotp.TOTP(secret).at(FIXED_TIME),
    )


def test_unenrolled_administrator_rejected(administrator):
    assert not verify(administrator, "123456")


@pytest.mark.parametrize(
    "code",
    [None, 123456, "", "12345", "1234567", "abcdef", "１２３４５６"],
)
def test_malformed_codes_rejected(enrolled, code):
    state, _ = enrolled

    assert not verify(state, code)


def test_wrong_encryption_key_fails_closed(enrolled, monkeypatch):
    state, secret = enrolled

    monkeypatch.setenv(
        "BIMS_MFA_ENCRYPTION_KEY",
        Fernet.generate_key().decode("ascii"),
    )

    with pytest.raises(MFAUnavailable):
        verify(state, pyotp.TOTP(secret).at(FIXED_TIME))
