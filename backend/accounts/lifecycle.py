"""Shared account lifecycle eligibility rules."""

from rest_framework.exceptions import PermissionDenied

from .capabilities import Role

OPERATIONAL_ROLES = frozenset({Role.BARANGAY_ADMIN, Role.BARANGAY_STAFF, Role.HEALTH_WORKER})


def assigned_role(state) -> bool:
    return state.role in set(Role) and (
        state.provisioning_origin == "existing"
        or (state.provisioning_origin == "staff_identity" and state.role in OPERATIONAL_ROLES)
        or (
            state.provisioning_origin == "administrator_identity"
            and state.role == Role.SYSTEM_ADMIN
        )
    )


def initial_token_allowed(user, state) -> bool:
    return assigned_role(state) and not (
        state.provisioning_origin == "staff_identity" and user.password_changed_at is None
    )


def has_inactive_classification(state):
    """Treat either populated lifecycle field as a recovery restriction."""
    return state.inactive_reason is not None or state.inactive_since is not None


def require_ordinary_recovery_eligibility(user, state):
    """Reject suspended, ambiguous and inconsistent recovery targets."""
    if (
        not assigned_role(state)
        or has_inactive_classification(state)
        or (not user.is_active and not state.initial_activation_pending)
        or (user.is_active and state.initial_activation_pending)
    ):
        raise PermissionDenied("Inactive account requires reviewed activation.")


def authenticated_access_allowed(user, state):
    """Require a consistent active managed account."""
    return (
        assigned_role(state)
        and user.is_active
        and not state.initial_activation_pending
        and not has_inactive_classification(state)
    )


def authenticated_lifecycle_filters():
    """Database predicates for consistent active managed accounts."""
    return {
        "role__in": list(Role),
        "provisioning_origin__in": [
            "existing",
            "staff_identity",
            "administrator_identity",
        ],
        "account__is_active": True,
        "initial_activation_pending": False,
        "inactive_reason__isnull": True,
        "inactive_since__isnull": True,
    }
