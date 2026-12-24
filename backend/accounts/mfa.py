"""Encrypted administrator TOTP credentials and replay protection."""

import hmac
import os
import re
from time import time

import pyotp
from cryptography.fernet import Fernet, InvalidToken
from django.db import transaction
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables

from audit.services import record_event

from .admin_services import _lock_administration
from .capabilities import Role
from .lifecycle import authenticated_lifecycle_filters
from .models import AccountAuthorization, AdministratorMFA

TOTP_INTERVAL = 30
TOTP_DIGITS = 6


class MFAUnavailable(Exception):
    """MFA cannot be performed securely."""


def _cipher():
    key = os.environ.get("BIMS_MFA_ENCRYPTION_KEY", "")

    if not key:
        raise MFAUnavailable("MFA encryption is unavailable.")

    try:
        return Fernet(key.encode("ascii"))
    except (ValueError, UnicodeError):
        raise MFAUnavailable("MFA encryption is unavailable.") from None


def generate_secret():
    return pyotp.random_base32(length=32)


def _context(authorization_id):
    return f"bims:administrator-mfa:v1:{authorization_id}:".encode("ascii")


def encrypt_secret(authorization_id, secret):
    if not isinstance(secret, str) or not re.fullmatch(r"[A-Z2-7]{32}", secret):
        raise ValueError("Invalid authenticator secret.")

    return _cipher().encrypt(_context(authorization_id) + secret.encode("ascii"))


def decrypt_secret(authorization_id, encrypted_secret):
    try:
        plaintext = _cipher().decrypt(bytes(encrypted_secret))
    except (InvalidToken, ValueError, TypeError):
        raise MFAUnavailable("MFA credential is unavailable.") from None

    context = _context(authorization_id)

    if not plaintext.startswith(context):
        raise MFAUnavailable("MFA credential is unavailable.")

    try:
        secret = plaintext[len(context) :].decode("ascii")
    except UnicodeError:
        raise MFAUnavailable("MFA credential is unavailable.") from None

    if not re.fullmatch(r"[A-Z2-7]{32}", secret):
        raise MFAUnavailable("MFA credential is unavailable.")

    return secret


def _valid_code(code):
    return isinstance(code, str) and re.fullmatch(r"[0-9]{6}", code) is not None


def _matching_step(secret, code, last_step=None):
    if not _valid_code(code):
        return None

    current = int(time()) // TOTP_INTERVAL

    totp = pyotp.TOTP(
        secret,
        digits=TOTP_DIGITS,
        interval=TOTP_INTERVAL,
    )

    # Permit one adjacent time step for clock differences.
    # Prefer the newest matching step and never accept a replay.
    for step in (current + 1, current, current - 1):
        if step < 0:
            continue

        if last_step is not None and step <= last_step:
            continue

        expected = totp.generate_otp(step)

        if hmac.compare_digest(expected, code):
            return step

    return None


@transaction.atomic
def verify_administrator_code(*, account_id, revision, code):
    """Consume one unused code for a current administrator revision.

    The caller must enforce authentication, CSRF and rate limiting.
    This service does not establish an authenticated session.
    """

    if type(account_id) is not int or account_id <= 0:
        return False

    if type(revision) is not int or revision <= 0:
        return False

    if not _valid_code(code):
        return False

    _lock_administration()

    state = (
        AccountAuthorization.objects.select_for_update()
        .filter(
            account_id=account_id,
            **authenticated_lifecycle_filters(),
            role=Role.SYSTEM_ADMIN,
            revision=revision,
        )
        .first()
    )

    if state is None:
        return False

    credential = (
        AdministratorMFA.objects.select_for_update()
        .filter(
            authorization=state,
            confirmed_at__isnull=False,
        )
        .first()
    )

    if credential is None:
        return False

    secret = decrypt_secret(
        state.pk,
        credential.encrypted_secret,
    )

    step = _matching_step(
        secret,
        code,
        credential.last_accepted_step,
    )

    if step is None:
        return False

    credential.last_accepted_step = step
    credential.save(update_fields=["last_accepted_step"])

    record_event(
        action="accounts.admin.mfa_verified",
        target=state.account,
        actor=state.account,
    )

    return True


@sensitive_variables()
@transaction.atomic
def enroll_administrator(*, account_id, secret, code, expected_revision=None):
    """Trusted operator enrollment after authenticator confirmation.

    Never expose this service through a password-only HTTP endpoint.
    """

    _lock_administration()

    state = (
        AccountAuthorization.objects.select_for_update()
        .filter(
            account_id=account_id,
            role=Role.SYSTEM_ADMIN,
        )
        .first()
    )

    if state is None:
        return False

    from .administrator_identities import administrator_enrollment_eligible
    from .lifecycle import authenticated_access_allowed

    user = state.account

    existing_eligible = authenticated_access_allowed(user, state) and user.has_usable_password()

    pending_eligible = administrator_enrollment_eligible(user, state)

    if not (existing_eligible or pending_eligible):
        return False

    if pending_eligible and expected_revision is None:
        return False

    if state.revision >= 9223372036854775807:
        return False

    if expected_revision is not None and (
        type(expected_revision) is not int or state.revision != expected_revision
    ):
        return False

    # Existing credentials require a separate reviewed recovery process.
    if AdministratorMFA.objects.filter(
        authorization=state,
    ).exists():
        return False

    encrypted = encrypt_secret(state.pk, secret)

    step = _matching_step(secret, code)

    if step is None:
        return False

    AdministratorMFA.objects.create(
        authorization=state,
        encrypted_secret=encrypted,
        confirmed_at=timezone.now(),
        last_accepted_step=step,
    )

    # Invalidate sessions established before enrollment.
    state.revision += 1
    state.save(update_fields=["revision"])

    record_event(
        action="accounts.admin.mfa_enrolled",
        target=state.account,
        metadata={"method": "trusted_operator"},
    )

    return True
