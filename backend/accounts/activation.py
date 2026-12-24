"""Expiring account activation and recovery credentials."""

from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import PasswordResetTokenGenerator
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import F
from rest_framework.exceptions import PermissionDenied

from audit.services import record_event

from .admin_services import (
    _lock_administration,
    _require_actor,
    _target,
)
from .capabilities import Capability, Role
from .lifecycle import (
    has_inactive_classification,
    initial_token_allowed,
    require_ordinary_recovery_eligibility,
)
from .models import AccountAuthorization, User


class ActivationTokenGenerator(PasswordResetTokenGenerator):
    key_salt = "accounts.activation.ActivationTokenGenerator"

    def _make_hash_value(self, user, timestamp):
        state = AccountAuthorization.objects.get(account=user)

        return (
            f"{super()._make_hash_value(user, timestamp)}:"
            f"{state.revision}:{state.role}:{user.is_active}"
        )

    def check_token(self, user, token):
        if not super().check_token(user, token):
            return False

        try:
            timestamp = int(token.split("-", 1)[0], 36)
        except (ValueError, TypeError, AttributeError):
            return False

        age = self._num_seconds(self._now()) - timestamp

        return 0 <= age <= 900


activation_tokens = ActivationTokenGenerator()


@transaction.atomic
def issue_activation(*, actor, account_id):
    """Issue a 15-minute credential and invalidate previous access."""
    _lock_administration()
    _require_actor(actor, Capability.ACCOUNT_RECOVER)

    user, state = _target(actor, account_id)
    require_ordinary_recovery_eligibility(user, state)
    if not initial_token_allowed(user, state):
        raise PermissionDenied("Initial onboarding requires a temporary password.")

    if state.role == Role.SYSTEM_ADMIN:
        raise PermissionDenied("Administrator recovery requires operator review.")

    if user.groups.exists() or user.user_permissions.exists():
        raise ValidationError("Legacy permissions require reviewed migration.")

    user.is_active = False
    user.set_unusable_password()
    user.password_change_required = False
    user.temporary_password_issued_at = None
    user.temporary_password_expires_at = None
    user.save(
        update_fields=[
            "is_active",
            "password",
            "password_change_required",
            "temporary_password_issued_at",
            "temporary_password_expires_at",
        ]
    )

    AccountAuthorization.objects.filter(pk=state.pk).update(
        revision=F("revision") + 1,
        initial_activation_pending=True,
    )

    token = activation_tokens.make_token(user)

    record_event(
        action="accounts.admin.activation_issued",
        target=user,
        actor=actor,
    )

    return token


@transaction.atomic
def complete_activation(*, account_id, token, password):
    """Consume an activation credential and establish a password."""
    _lock_administration()

    if (
        type(account_id) is not int
        or account_id <= 0
        or not isinstance(token, str)
        or not isinstance(password, str)
        or len(token) > 256
        or len(password) > 1024
    ):
        raise ValidationError("Invalid activation request.")

    user = User.objects.select_for_update().filter(pk=account_id).first()

    if user is None:
        raise ValidationError("Invalid or expired activation credential.")

    state = AccountAuthorization.objects.select_for_update().filter(account=user).first()

    if (
        state is None
        or not initial_token_allowed(user, state)
        or not state.initial_activation_pending
        or has_inactive_classification(state)
        or state.role == Role.SYSTEM_ADMIN
        or user.is_active
        or user.is_superuser
        or user.is_staff
        or user.has_usable_password()
        or user.groups.exists()
        or user.user_permissions.exists()
        or not activation_tokens.check_token(user, token)
    ):
        raise ValidationError("Invalid or expired activation credential.")

    validate_password(password, user=user)

    user.set_password(password)
    user.is_active = True
    from django.utils import timezone

    user.password_changed_at = timezone.now()
    user.save(update_fields=["password", "is_active", "password_changed_at"])

    AccountAuthorization.objects.filter(pk=state.pk).update(
        revision=F("revision") + 1,
        initial_activation_pending=False,
    )

    record_event(
        action="accounts.admin.activation_completed",
        target=user,
        actor=user,
    )

    return user
