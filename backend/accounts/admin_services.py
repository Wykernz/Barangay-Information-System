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


def administrator_is_ready(user, state):
    """Conservatively identify administrators eligible for normal access."""
    from django.contrib.auth.hashers import identify_hasher

    from .lifecycle import authenticated_access_allowed
    from .mfa import MFAUnavailable, decrypt_secret
    from .models import AdministratorMFA

    if (
        state.role != Role.SYSTEM_ADMIN
        or not authenticated_access_allowed(user, state)
        or not user.has_usable_password()
        or user.password_change_required
        or user.is_staff
        or user.is_superuser
        or user.groups.exists()
        or user.user_permissions.exists()
    ):
        return False

    # Newly provisioned administrators must complete password replacement
    # before they count as usable administrators.
    if state.provisioning_origin == "administrator_identity" and (
        user.password_changed_at is None
        or user.temporary_password_issued_at is not None
        or user.temporary_password_expires_at is not None
        or state.capability_grants.exists()
    ):
        return False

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


def _protect_last_admin(user, state):
    """Caller must hold the administration transaction lock."""
    if state.role != Role.SYSTEM_ADMIN or not user.is_active:
        return

    remaining = (
        AccountAuthorization.objects.filter(
            role=Role.SYSTEM_ADMIN,
            account__is_active=True,
            account__password_change_required=False,
            initial_activation_pending=False,
            inactive_reason__isnull=True,
            inactive_since__isnull=True,
        )
        .exclude(account=user)
        .select_related("account")
    )

    if not any(administrator_is_ready(candidate.account, candidate) for candidate in remaining):
        raise ValidationError("The last active system administrator is protected.")


def _invalidate_authorization(state):
    AccountAuthorization.objects.filter(pk=state.pk).update(
        revision=F("revision") + 1,
    )


@transaction.atomic
def change_account_role(*, actor, account_id, role, expected_revision):
    _lock_administration()
    _require_actor(actor, Capability.ACCOUNT_ASSIGN_ROLE)

    role = _resolve_role(role)
    user, state = _target(actor, account_id)

    from rest_framework.exceptions import APIException

    from .staff_identities import validate_revision

    if state.role is None:
        raise PermissionDenied("Initial role assignment is required.")
    if role == Role.SYSTEM_ADMIN and state.role != role:
        raise PermissionDenied("Administrator promotion requires operator review.")
    if state.role == Role.SYSTEM_ADMIN and state.role != role:
        raise PermissionDenied(
            "System administrator role changes require dedicated administrator management."
        )
    revision = validate_revision(expected_revision)
    if state.revision != revision:
        error = APIException("Account setup changed. Refresh and review.")
        error.status_code = 409
        raise error

    if state.role == role:
        return user

    if revision == 9223372036854775807:
        raise ValidationError("Authorization revision unavailable.")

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
        metadata={
            "previous_role": previous,
            "role": role.value,
            "previous_revision": revision,
            "revision": revision + 1,
        },
    )

    return user


@transaction.atomic
def deactivate_account(*, actor, account_id):
    _lock_administration()
    _require_actor(actor, Capability.ACCOUNT_DEACTIVATE)

    user, state = _target(actor, account_id)
    _protect_last_admin(user, state)

    if state.role is None:
        raise PermissionDenied("Unassigned identity cannot be deactivated.")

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
