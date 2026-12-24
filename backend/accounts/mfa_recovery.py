"""Controlled administrator authenticator recovery.

HTTP callers must enforce authentication, CSRF, shared rate limits,
strict serialization and separate denial auditing.
"""

from django.contrib.auth import get_user_model
from django.db import transaction
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables
from rest_framework.exceptions import APIException, PermissionDenied

from audit.services import record_event

from .admin_services import _lock_administration, _require_actor
from .capabilities import Capability, Role
from .credentials import validate_reactivation_input
from .lifecycle import authenticated_access_allowed
from .mfa import verify_administrator_code
from .models import AccountAuthorization, AdministratorMFA
from .session_security import (
    SESSION_REVISION_KEY,
    administrator_mfa_is_valid,
)
from .staff_identities import MAX_REVISION, validate_revision


class MFARecoveryConflict(APIException):
    status_code = 409
    default_detail = "Recovery state changed. Refresh and review."
    default_code = "mfa_recovery_conflict"


def _recovery_target(account_id):
    if type(account_id) is not int or account_id <= 0:
        raise PermissionDenied("Administrator recovery unavailable.")

    user = get_user_model().objects.select_for_update().filter(pk=account_id).first()

    if user is None:
        raise PermissionDenied("Administrator recovery unavailable.")

    state = (
        AccountAuthorization.objects.select_for_update()
        .filter(account_id=account_id, role=Role.SYSTEM_ADMIN)
        .first()
    )

    if (
        state is None
        or not authenticated_access_allowed(user, state)
        or not user.has_usable_password()
        or user.is_superuser
        or user.is_staff
        or user.password_change_required
        or user.groups.exists()
        or user.user_permissions.exists()
    ):
        raise PermissionDenied("Administrator recovery unavailable.")

    credential = AdministratorMFA.objects.select_for_update().filter(authorization=state).first()

    if credential is None:
        raise PermissionDenied("Administrator recovery unavailable.")

    return user, state, credential


@sensitive_variables()
@transaction.atomic
def authorize_authenticator_recovery(
    *,
    request,
    account_id,
    expected_revision,
    reason,
    code,
    review_confirmed,
):
    """Authorize replacement of another administrator's authenticator."""

    _lock_administration()

    if (
        not request.user.is_authenticated
        or request.user.password_change_required
        or not administrator_mfa_is_valid(request)
        or request.user.pk == account_id
    ):
        raise PermissionDenied("Verified administrator required.")

    _require_actor(request.user, Capability.SECURITY_MANAGE)

    reason = validate_reactivation_input(
        reason=reason,
        code=code,
        review_confirmed=review_confirmed,
    )

    revision = validate_revision(expected_revision)

    user, state, credential = _recovery_target(account_id)

    if state.revision != revision:
        raise MFARecoveryConflict()

    # Reserve revision capacity for both authorization and replacement.
    if state.revision >= MAX_REVISION - 1:
        raise PermissionDenied("Administrator recovery unavailable.")

    if (
        credential.recovery_requested_at is not None
        or credential.confirmed_at is None
        or credential.last_accepted_step is None
    ):
        raise MFARecoveryConflict()

    if not verify_administrator_code(
        account_id=request.user.pk,
        revision=request.session.get(SESSION_REVISION_KEY),
        code=code,
    ):
        raise PermissionDenied("Authenticator verification failed.")

    now = timezone.now()

    credential.recovery_requested_at = now
    credential.confirmed_at = None
    credential.last_accepted_step = None

    credential.save(
        update_fields=[
            "recovery_requested_at",
            "confirmed_at",
            "last_accepted_step",
        ]
    )

    state.revision += 1
    state.save(update_fields=["revision"])

    record_event(
        action="accounts.admin.mfa_recovery_authorized",
        actor=request.user,
        target=user,
        metadata={
            "reason": reason,
            "review_confirmed": True,
            "previous_revision": str(revision),
            "revision": str(state.revision),
            "outcome": "replacement_pending",
        },
    )

    return {
        "account_id": user.pk,
        "authorization_revision": str(state.revision),
        "recovery_pending": True,
    }


@sensitive_variables()
@transaction.atomic
def complete_authenticator_recovery(
    *,
    account_id,
    expected_revision,
    secret,
    code,
    operator_reference,
):
    """Complete an authorized recovery through a trusted operator."""

    from .mfa import (
        _matching_step,
        decrypt_secret,
        encrypt_secret,
    )

    _lock_administration()

    if (
        not isinstance(operator_reference, str)
        or not 10 <= len(operator_reference.strip()) <= 150
        or any(ord(character) < 32 or ord(character) == 127 for character in operator_reference)
    ):
        raise PermissionDenied("Operator review reference required.")

    revision = validate_revision(expected_revision)

    user, state, credential = _recovery_target(account_id)

    if state.revision != revision:
        raise MFARecoveryConflict()

    if state.revision >= MAX_REVISION:
        raise PermissionDenied("Administrator recovery unavailable.")

    if (
        credential.recovery_requested_at is None
        or credential.confirmed_at is not None
        or credential.last_accepted_step is not None
    ):
        raise MFARecoveryConflict()

    previous_secret = decrypt_secret(
        state.pk,
        credential.encrypted_secret,
    )

    if secret == previous_secret:
        raise PermissionDenied("Replacement authenticator required.")

    encrypted = encrypt_secret(state.pk, secret)
    step = _matching_step(secret, code)

    if step is None:
        raise PermissionDenied("Authenticator confirmation failed.")

    credential.encrypted_secret = encrypted
    credential.confirmed_at = timezone.now()
    credential.last_accepted_step = step
    credential.recovery_requested_at = None

    credential.save(
        update_fields=[
            "encrypted_secret",
            "confirmed_at",
            "last_accepted_step",
            "recovery_requested_at",
        ]
    )

    state.revision += 1
    state.save(update_fields=["revision"])

    record_event(
        action="accounts.admin.mfa_recovery_completed",
        actor=None,
        target=user,
        metadata={
            "operator_reference": operator_reference.strip(),
            "previous_revision": str(revision),
            "revision": str(state.revision),
            "outcome": "replacement_confirmed",
            "source": "trusted_operator",
        },
    )

    return {
        "account_id": user.pk,
        "authorization_revision": str(state.revision),
        "recovery_pending": False,
    }


@sensitive_variables()
@transaction.atomic
def authorize_emergency_recovery(
    *,
    account_id,
    expected_revision,
    reason,
    operator_reference,
    review_confirmed,
):
    """Trusted operator authorization when no other ready admin exists."""

    from .admin_services import administrator_is_ready

    _lock_administration()

    if review_confirmed is not True:
        raise PermissionDenied("Emergency recovery review required.")

    for value, minimum, maximum in (
        (reason, 10, 500),
        (operator_reference, 10, 150),
    ):
        if (
            type(value) is not str
            or not minimum <= len(value.strip()) <= maximum
            or any(ord(c) < 32 or ord(c) == 127 for c in value)
        ):
            raise PermissionDenied("Invalid recovery review information.")

        try:
            value.encode("utf-8")
        except UnicodeEncodeError:
            raise PermissionDenied("Invalid recovery review information.") from None

    revision = validate_revision(expected_revision)
    user, state, credential = _recovery_target(account_id)

    if state.revision != revision:
        raise MFARecoveryConflict()

    if state.revision >= MAX_REVISION - 1:
        raise PermissionDenied("Administrator recovery unavailable.")

    if (
        credential.recovery_requested_at is not None
        or credential.confirmed_at is None
        or credential.last_accepted_step is None
    ):
        raise MFARecoveryConflict()

    if not administrator_is_ready(user, state):
        raise PermissionDenied("Target requires a separate account security review.")

    remaining = (
        AccountAuthorization.objects.select_for_update()
        .filter(role=Role.SYSTEM_ADMIN)
        .exclude(account_id=account_id)
        .select_related("account")
        .order_by("pk")
    )

    if any(administrator_is_ready(candidate.account, candidate) for candidate in remaining):
        raise PermissionDenied(
            "Another eligible administrator exists. Use normal recovery authorization."
        )

    credential.recovery_requested_at = timezone.now()
    credential.confirmed_at = None
    credential.last_accepted_step = None

    credential.save(
        update_fields=[
            "recovery_requested_at",
            "confirmed_at",
            "last_accepted_step",
        ]
    )

    state.revision += 1
    state.save(update_fields=["revision"])

    record_event(
        action="accounts.admin.mfa_emergency_recovery_authorized",
        actor=None,
        target=user,
        metadata={
            "reason": reason.strip(),
            "operator_reference": operator_reference.strip(),
            "review_confirmed": True,
            "previous_revision": str(revision),
            "revision": str(state.revision),
            "source": "trusted_operator",
            "outcome": "replacement_pending",
        },
    )

    return {
        "account_id": user.pk,
        "authorization_revision": str(state.revision),
        "recovery_pending": True,
    }
