"""Distinct managed identity creation and first operational role assignment."""

import re
import unicodedata

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from rest_framework.exceptions import PermissionDenied

from audit.services import record_event

from .capabilities import Capability, Role
from .initial_role_audit import InitialRoleDenied
from .lifecycle import OPERATIONAL_ROLES, has_inactive_classification
from .models import AccountAuthorization, AdministratorMFA, User

MAX_REVISION = 9223372036854775807


def validate_revision(value: object) -> int:
    if (
        not isinstance(value, str)
        or re.fullmatch(r"[1-9][0-9]{0,18}", value) is None
        or int(value) > MAX_REVISION
    ):
        raise ValidationError("Invalid authorization revision.")
    return int(value)


def validate_identity_text(value: object, *, username: bool = False) -> str:
    if not isinstance(value, str):
        raise ValidationError("Invalid identity fields.")
    # Reject controls before trimming, including leading/trailing newlines.
    if any(unicodedata.category(char).startswith("C") for char in value):
        raise ValidationError("Invalid identity fields.")
    value = value.strip()
    if username:
        value = User.normalize_username(value)
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        raise ValidationError("Invalid identity fields.") from None
    if not 1 <= len(value) <= 150:
        raise ValidationError("Invalid identity fields.")
    if username:
        try:
            User._meta.get_field("username").run_validators(value)
        except ValidationError:
            raise ValidationError("Invalid username.") from None
    return value


def operational_role(value: object) -> Role:
    if not isinstance(value, str) or value not in OPERATIONAL_ROLES:
        raise ValidationError("Choose an operational role.")
    return Role(value)


def has_privileges(user: User, state: AccountAuthorization) -> bool:
    return (
        user.is_staff
        or user.is_superuser
        or user.groups.exists()
        or user.user_permissions.exists()
        or state.capability_grants.exists()
        or AdministratorMFA.objects.filter(authorization=state).exists()
    )


def initial_assignment_eligible(user: User, state: AccountAuthorization) -> bool:
    return (
        state.provisioning_origin == "staff_identity"
        and state.role is None
        and not user.is_active
        and not user.has_usable_password()
        and not user.password_change_required
        and not state.initial_activation_pending
        and not has_inactive_classification(state)
        and user.temporary_password_issued_at is None
        and user.temporary_password_expires_at is None
        and user.password_changed_at is None
        and not has_privileges(user, state)
    )


@transaction.atomic
def create_staff_identity(*, actor: User, username: object, display_name: object) -> User:
    from .admin_services import _lock_administration, _require_actor

    _lock_administration()
    _require_actor(actor, Capability.ACCOUNT_CREATE)
    username = validate_identity_text(username, username=True)
    display_name = validate_identity_text(display_name)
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
    try:
        # Savepoint keeps a uniqueness failure from poisoning the outer wrapper.
        with transaction.atomic():
            user.full_clean()
            user.save()
    except (IntegrityError, ValidationError):
        raise ValidationError(
            "Identity could not be created. Verify the identity fields."
        ) from None
    AccountAuthorization.objects.create(
        account=user,
        role=None,
        provisioning_origin="staff_identity",
        initial_activation_pending=False,
    )
    record_event(
        action="accounts.admin.identity_created",
        target=user,
        actor=actor,
        metadata={"state": "unassigned", "revision": 1},
    )
    return user


@transaction.atomic
def assign_initial_staff_role(
    *, actor: User, account_id: int, role: object, expected_revision: object
) -> User:
    from .admin_services import _lock_administration, _require_actor, _target

    _lock_administration()
    _require_actor(actor, Capability.ACCOUNT_ASSIGN_ROLE)
    role = operational_role(role)
    revision = validate_revision(expected_revision)
    try:
        user, state = _target(actor, account_id)
    except (ValidationError, PermissionDenied):
        raise InitialRoleDenied("target_unavailable") from None
    if state.role == Role.SYSTEM_ADMIN:
        raise InitialRoleDenied("target_unavailable")
    if state.provisioning_origin != "staff_identity" or has_inactive_classification(state):
        raise InitialRoleDenied("target_ineligible", target=user)
    if state.role in OPERATIONAL_ROLES and not has_privileges(user, state):
        raise InitialRoleDenied("stale_revision", target=user)
    if not initial_assignment_eligible(user, state):
        raise InitialRoleDenied("target_ineligible", target=user)
    if state.revision != revision:
        raise InitialRoleDenied("stale_revision", target=user)
    if state.revision == MAX_REVISION:
        raise InitialRoleDenied("target_ineligible", target=user)
    state.role = role
    state.initial_activation_pending = True
    state.revision += 1
    state.save(update_fields=["role", "initial_activation_pending", "revision"])
    record_event(
        action="accounts.admin.initial_role_assigned",
        target=user,
        actor=actor,
        metadata={
            "previous_role": None,
            "role": role.value,
            "previous_revision": revision,
            "revision": state.revision,
        },
    )
    return user
