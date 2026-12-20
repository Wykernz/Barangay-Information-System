"""Transactional account administration using explicit authorization."""

from django.core.exceptions import ValidationError
from django.db import connection, transaction
from django.db.models import F
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from audit.services import record_event

from .authorization import is_authorized
from .capabilities import Capability, Role
from .models import AccountAuthorization, User
from .principal_loader import load_principal


def _lock_administration():
    # Serialize administrative mutations, including last-admin checks.
    if connection.vendor != "postgresql":
        raise RuntimeError("Account administration requires PostgreSQL.")

    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s)", [716232902])


def _require_actor(actor, capability):
    principal = load_principal(actor)

    if (
        principal is None
        or principal.role != Role.SYSTEM_ADMIN
        or not is_authorized(principal, capability)
    ):
        raise PermissionDenied("Account administration is not permitted.")


def _resolve_role(role):
    try:
        return Role(role)
    except (ValueError, TypeError):
        raise ValidationError("Invalid account role.") from None


def _target(actor, account_id):
    if type(account_id) is not int or account_id <= 0:
        raise ValidationError("Invalid account identifier.")

    if actor.pk == account_id:
        raise PermissionDenied("You cannot modify your own access.")

    user = User.objects.select_for_update().filter(pk=account_id).first()

    if user is None:
        raise ValidationError("Account unavailable.")

    state = AccountAuthorization.objects.select_for_update().filter(account=user).first()

    if state is None:
        raise ValidationError("Account requires reviewed authorization migration.")

    if user.is_superuser or user.is_staff:
        raise ValidationError("Legacy privileged account requires operator review.")

    return user, state


def _protect_last_admin(user, state):
    if state.role != Role.SYSTEM_ADMIN or not user.is_active:
        return

    remaining = AccountAuthorization.objects.filter(
        role=Role.SYSTEM_ADMIN,
        account__is_active=True,
    ).exclude(account=user)

    if not remaining.exists():
        raise ValidationError("The last active system administrator is protected.")


def _invalidate_authorization(state):
    AccountAuthorization.objects.filter(pk=state.pk).update(
        revision=F("revision") + 1,
    )


@transaction.atomic
def provision_account(*, actor, username, display_name, role):
    _lock_administration()
    _require_actor(actor, Capability.ACCOUNT_CREATE)
    role = _resolve_role(role)

    if role == Role.SYSTEM_ADMIN:
        raise PermissionDenied("Administrator provisioning requires operator review.")

    if not isinstance(username, str) or not isinstance(display_name, str):
        raise ValidationError("Invalid account details.")

    username = User.normalize_username(username.strip())
    display_name = display_name.strip()

    if not username or not display_name:
        raise ValidationError("Username and display name are required.")

    if User.objects.filter(username__iexact=username).exists():
        raise ValidationError("Username is unavailable.")

    user = User(
        username=username,
        first_name=display_name,
        is_active=False,
        is_staff=False,
        is_superuser=False,
    )
    user.set_unusable_password()
    user.full_clean()
    user.save()

    AccountAuthorization.objects.create(
        account=user,
        role=role,
        initial_activation_pending=True,
    )

    record_event(
        action="accounts.admin.provision",
        target=user,
        actor=actor,
        metadata={"role": role.value},
    )

    return user


@transaction.atomic
def change_account_role(*, actor, account_id, role):
    _lock_administration()
    _require_actor(actor, Capability.ACCOUNT_ASSIGN_ROLE)

    role = _resolve_role(role)
    user, state = _target(actor, account_id)

    if state.role == role:
        return user

    if role == Role.SYSTEM_ADMIN:
        raise PermissionDenied("Administrator promotion requires operator review.")

    if state.role == Role.SYSTEM_ADMIN:
        raise PermissionDenied(
            "System administrator role changes require dedicated administrator management."
        )

    _protect_last_admin(user, state)

    # Prevent legacy group or direct permissions from surviving a role change.
    # Existing accounts require migration review before this operation.
    if user.groups.exists() or user.user_permissions.exists():
        raise ValidationError("Legacy permissions require reviewed migration.")

    previous = state.role

    state.capability_grants.all().delete()
    state.role = role
    state.initial_activation_pending = False

    # Do not silently make historical inactive accounts eligible.
    if user.is_active:
        state.inactive_reason = "role_changed"
        state.inactive_since = timezone.now()
    elif state.inactive_reason is None:
        state.inactive_reason = "review_required"
        state.inactive_since = None

    state.save(
        update_fields=[
            "role",
            "initial_activation_pending",
            "inactive_reason",
            "inactive_since",
        ]
    )
    _invalidate_authorization(state)

    # A role change disables access pending reviewed authorization/activation.
    user.is_active = False
    user.save(update_fields=["is_active"])

    record_event(
        action="accounts.admin.role_change",
        target=user,
        actor=actor,
        metadata={"previous_role": previous, "role": role.value},
    )

    return user


@transaction.atomic
def deactivate_account(*, actor, account_id):
    _lock_administration()
    _require_actor(actor, Capability.ACCOUNT_DEACTIVATE)

    user, state = _target(actor, account_id)
    _protect_last_admin(user, state)

    was_pending = state.initial_activation_pending
    state.initial_activation_pending = False

    # Preserve unknown historical eligibility on repeated deactivation.
    if user.is_active or was_pending:
        state.inactive_reason = "deactivated"
        state.inactive_since = timezone.now()
    elif state.inactive_reason is None:
        state.inactive_reason = "review_required"
        state.inactive_since = None

    state.save(
        update_fields=[
            "initial_activation_pending",
            "inactive_reason",
            "inactive_since",
        ]
    )
    user.is_active = False
    user.save(update_fields=["is_active"])
    _invalidate_authorization(state)

    record_event(
        action="accounts.admin.deactivate",
        target=user,
        actor=actor,
    )

    return user


@transaction.atomic
def revoke_account_sessions(*, actor, account_id):
    """Invalidate previously bound sessions without disabling the account."""
    _lock_administration()
    _require_actor(actor, Capability.SESSION_REVOKE)

    user, state = _target(actor, account_id)
    _invalidate_authorization(state)

    record_event(
        action="accounts.admin.sessions_revoke",
        target=user,
        actor=actor,
    )

    return user
