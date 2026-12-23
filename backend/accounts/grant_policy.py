"""Conservative policy for administrator-managed capability grants.

This module does not authorize an administrator, mutate grants,
or replace the existing principal evaluator.

Mutation services must enforce fresh administrator authorization,
MFA, transaction locking, record existence, revision checks,
session invalidation and audit requirements separately.
"""

from types import MappingProxyType

from rest_framework.exceptions import PermissionDenied

from .authorization import Grant, RecordScope
from .capabilities import Capability, Decision, Role, policy_decision
from .lifecycle import OPERATIONAL_ROLES, authenticated_access_allowed

# Only explicitly reviewed capability/resource pairs may be assigned.
# Unsupported capabilities and global assignments remain unavailable.
ASSIGNABLE_RECORD_RESOURCES = MappingProxyType(
    {
        Capability.RESIDENT_VIEW: frozenset({"resident"}),
    }
)


def require_grant_target_eligibility(*, actor_id, user, state):
    """Check a target using fresh, transaction-locked account state."""
    if (
        type(actor_id) is not int
        or actor_id <= 0
        or type(user.pk) is not int
        or user.pk <= 0
        or actor_id == user.pk
        or state is None
        or state.account_id != user.pk
        or user.is_staff
        or user.is_superuser
    ):
        raise PermissionDenied("Account is unavailable for permission editing.")

    try:
        role = Role(state.role)
    except (TypeError, ValueError):
        raise PermissionDenied("Account is unavailable for permission editing.") from None

    if (
        role not in OPERATIONAL_ROLES
        or not authenticated_access_allowed(user, state)
        or user.password_change_required
        or not user.has_usable_password()
        or user.password_changed_at is None
        or user.temporary_password_issued_at is not None
        or user.temporary_password_expires_at is not None
        or user.groups.exists()
        or user.user_permissions.exists()
    ):
        raise PermissionDenied("Account is unavailable for permission editing.")

    return role


def require_assignable_grant(*, role, capability, resource, record_id):
    """Validate an assignment candidate, not actual operational access."""
    try:
        role = Role(role)
        capability = Capability(capability)
    except (TypeError, ValueError):
        raise PermissionDenied("Permission assignment is unavailable.") from None

    if (
        role not in OPERATIONAL_ROLES
        or policy_decision(role, capability) != Decision.RESTRICTED
        or not isinstance(resource, str)
        or resource not in ASSIGNABLE_RECORD_RESOURCES.get(capability, frozenset())
    ):
        raise PermissionDenied("Permission assignment is unavailable.")

    try:
        scope = RecordScope(resource, record_id)
        return Grant(capability, scope)
    except (TypeError, ValueError):
        raise PermissionDenied("Permission assignment is unavailable.") from None
