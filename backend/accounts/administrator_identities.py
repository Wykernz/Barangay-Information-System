"""Dedicated privileged identity provisioning."""

import re

from django.contrib.auth.hashers import identify_hasher
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables
from rest_framework.exceptions import PermissionDenied

from audit.services import record_event

from .administrator_onboarding_audit import AdministratorOnboardingDenied
from .capabilities import Capability, Role
from .lifecycle import has_inactive_classification
from .models import AccountAuthorization, AdministratorMFA, User
from .staff_identities import validate_identity_text


def pending_administrator_identity(user, state):
    return (
        state.provisioning_origin == "administrator_identity"
        and state.role == Role.SYSTEM_ADMIN
        and state.initial_activation_pending
        and not has_inactive_classification(state)
        and not user.is_active
        and not user.is_staff
        and not user.is_superuser
        and not user.has_usable_password()
        and not user.password_change_required
        and user.password_changed_at is None
        and user.temporary_password_issued_at is None
        and user.temporary_password_expires_at is None
        and not user.groups.exists()
        and not user.user_permissions.exists()
        and not state.capability_grants.exists()
    )


def administrator_credential_eligible(user, state):
    """Initial issuance or reviewed reissuance after expiration."""
    from .mfa import MFAUnavailable, decrypt_secret

    if (
        state.provisioning_origin != "administrator_identity"
        or state.role != Role.SYSTEM_ADMIN
        or state.revision >= 9223372036854775807
        or has_inactive_classification(state)
        or user.is_staff
        or user.is_superuser
        or user.password_changed_at is not None
        or user.groups.exists()
        or user.user_permissions.exists()
        or state.capability_grants.exists()
    ):
        return False

    pending = pending_administrator_identity(user, state)

    expired_initial = (
        user.is_active
        and not state.initial_activation_pending
        and user.password_change_required
        and user.has_usable_password()
        and user.temporary_password_issued_at is not None
        and user.temporary_password_expires_at is not None
        and user.temporary_password_issued_at < user.temporary_password_expires_at <= timezone.now()
    )

    if not (pending or expired_initial):
        return False

    if expired_initial:
        try:
            identify_hasher(user.password)
        except ValueError:
            return False

    credential = AdministratorMFA.objects.filter(
        authorization=state,
        confirmed_at__isnull=False,
        last_accepted_step__isnull=False,
    ).first()

    if credential is None:
        return False

    try:
        decrypt_secret(state.pk, credential.encrypted_secret)
    except MFAUnavailable:
        return False

    return True


def administrator_enrollment_eligible(user, state):
    return (
        pending_administrator_identity(user, state)
        and not AdministratorMFA.objects.filter(
            authorization=state,
        ).exists()
    )


def administrator_onboarding_status(user, state):
    """Directory presentation only; mutations recheck locked eligibility."""
    from .admin_services import administrator_is_ready
    from .mfa import MFAUnavailable, decrypt_secret

    if state is None or state.role != Role.SYSTEM_ADMIN:
        return None

    if administrator_is_ready(user, state):
        return "active"

    if administrator_enrollment_eligible(user, state):
        return "mfa_enrollment_pending"

    if administrator_credential_eligible(user, state):
        if state.initial_activation_pending:
            return "credentials_pending"
        return "temporary_expired"

    if (
        state.provisioning_origin == "administrator_identity"
        and user.is_active
        and not state.initial_activation_pending
        and not has_inactive_classification(state)
        and not user.is_staff
        and not user.is_superuser
        and user.password_change_required
        and user.password_changed_at is None
        and user.has_usable_password()
        and user.temporary_password_issued_at is not None
        and user.temporary_password_expires_at is not None
        and user.temporary_password_issued_at < user.temporary_password_expires_at
        and user.temporary_password_expires_at > timezone.now()
        and not user.groups.exists()
        and not user.user_permissions.exists()
        and not state.capability_grants.exists()
    ):
        credential = AdministratorMFA.objects.filter(
            authorization=state,
            confirmed_at__isnull=False,
            last_accepted_step__isnull=False,
        ).first()

        if credential is not None:
            try:
                identify_hasher(user.password)
                decrypt_secret(state.pk, credential.encrypted_secret)
            except (ValueError, MFAUnavailable):
                return "review_required"

            return "password_change_required"

    if (
        not user.is_active
        and not state.initial_activation_pending
        and state.inactive_reason == "deactivated"
        and state.inactive_since is not None
    ):
        return "deactivated"

    return "review_required"


@sensitive_variables()
def validate_administrator_creation(*, username, display_name, reason, code):
    username = validate_identity_text(username, username=True)
    display_name = validate_identity_text(display_name)

    if not isinstance(reason, str):
        raise ValidationError("Invalid provisioning justification.")

    reason = reason.strip()

    if not 10 <= len(reason) <= 500:
        raise ValidationError("Invalid provisioning justification.")

    try:
        reason.encode("utf-8")
    except UnicodeEncodeError:
        raise ValidationError("Invalid provisioning justification.") from None

    if any(ord(char) < 32 or ord(char) == 127 for char in reason):
        raise ValidationError("Invalid provisioning justification.")

    if not isinstance(code, str) or re.fullmatch(r"[0-9]{6}", code) is None:
        raise ValidationError("Invalid authenticator code.")

    return username, display_name, reason


@sensitive_variables()
@transaction.atomic
def create_administrator_identity(*, request, username, display_name, reason, code):
    from .admin_services import _lock_administration, _require_actor
    from .mfa import verify_administrator_code
    from .session_security import (
        SESSION_REVISION_KEY,
        administrator_mfa_is_valid,
    )

    _lock_administration()

    if (
        not request.user.is_authenticated
        or request.user.password_change_required
        or not administrator_mfa_is_valid(request)
    ):
        raise PermissionDenied("Verified administrator required.")

    _require_actor(request.user, Capability.ACCOUNT_CREATE)

    username, display_name, reason = validate_administrator_creation(
        username=username,
        display_name=display_name,
        reason=reason,
        code=code,
    )

    if User.objects.filter(username__iexact=username).exists():
        raise ValidationError("Username is unavailable.")

    if not verify_administrator_code(
        account_id=request.user.pk,
        revision=request.session.get(SESSION_REVISION_KEY),
        code=code,
    ):
        raise AdministratorOnboardingDenied("mfa_rejected")

    user = User(
        username=username,
        first_name=display_name,
        is_active=False,
        is_staff=False,
        is_superuser=False,
    )
    user.set_unusable_password()

    try:
        with transaction.atomic():
            user.full_clean()
            user.save()
    except (IntegrityError, ValidationError):
        raise ValidationError("Administrator identity could not be created.") from None

    AccountAuthorization.objects.create(
        account=user,
        role=Role.SYSTEM_ADMIN,
        provisioning_origin="administrator_identity",
        initial_activation_pending=True,
    )

    record_event(
        action="accounts.admin.administrator_identity_created",
        target=user,
        actor=request.user,
        metadata={
            "reason": reason,
            "revision": 1,
            "state": "mfa_enrollment_pending",
        },
    )

    return user
