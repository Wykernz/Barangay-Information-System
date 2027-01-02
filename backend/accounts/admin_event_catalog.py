"""Explicit administrative audit event classification."""

from dataclasses import dataclass


@dataclass(frozen=True)
class EventDefinition:
    label: str
    category: str
    outcome: str
    security_event: bool


EVENT_CATALOG = {
    "accounts.admin.identity_created": EventDefinition(
        "Staff identity created", "accounts", "success", False
    ),
    "accounts.admin.initial_role_assigned": EventDefinition(
        "Initial role assigned", "permissions", "success", False
    ),
    "accounts.admin.initial_role_assignment_denied": EventDefinition(
        "Initial role assignment rejected", "permissions", "denied", True
    ),
    "accounts.admin.administrator_identity_created": EventDefinition(
        "Administrator identity created", "accounts", "success", True
    ),
    "accounts.admin.administrator_identity_denied": EventDefinition(
        "Administrator identity creation rejected", "accounts", "denied", True
    ),
    "accounts.admin.administrator_credentials_issued": EventDefinition(
        "Administrator credentials issued", "credentials", "success", True
    ),
    "accounts.admin.administrator_credentials_denied": EventDefinition(
        "Administrator credential issuance rejected", "credentials", "denied", True
    ),
    "accounts.admin.activation_issued": EventDefinition(
        "Account activation issued", "credentials", "success", True
    ),
    "accounts.admin.activation_completed": EventDefinition(
        "Account activation completed", "accounts", "success", True
    ),
    "accounts.admin.deactivate": EventDefinition(
        "Account deactivated", "accounts", "success", True
    ),
    "accounts.admin.reactivate": EventDefinition(
        "Account reactivated", "accounts", "success", True
    ),
    "accounts.admin.reactivate_denied": EventDefinition(
        "Account reactivation rejected", "accounts", "denied", True
    ),
    "accounts.admin.role_change": EventDefinition(
        "Account role changed", "permissions", "success", True
    ),
    "accounts.admin.capability_granted": EventDefinition(
        "Individual permission granted", "permissions", "success", True
    ),
    "accounts.admin.capability_revoked": EventDefinition(
        "Individual permission revoked", "permissions", "success", True
    ),
    "accounts.admin.capability_change_denied": EventDefinition(
        "Permission change rejected", "permissions", "denied", True
    ),
    "accounts.admin.resident_permission_lookup": EventDefinition(
        "Permission target lookup recorded", "permissions", "recorded", True
    ),
    "accounts.admin.mfa_enrolled": EventDefinition(
        "Authenticator enrolled", "authenticator", "success", True
    ),
    "accounts.admin.mfa_verified": EventDefinition(
        "Authenticator verified", "authenticator", "success", True
    ),
    "accounts.admin.mfa_recovery_authorized": EventDefinition(
        "Authenticator recovery authorized", "authenticator", "success", True
    ),
    "accounts.admin.mfa_recovery_completed": EventDefinition(
        "Replacement authenticator confirmed", "authenticator", "success", True
    ),
    "accounts.admin.mfa_recovery_denied": EventDefinition(
        "Authenticator recovery rejected", "authenticator", "denied", True
    ),
    "accounts.admin.mfa_emergency_recovery_authorized": EventDefinition(
        "Emergency authenticator recovery authorized",
        "authenticator",
        "success",
        True,
    ),
    "accounts.admin.sessions_revoke": EventDefinition(
        "Account sessions invalidated", "sessions", "success", True
    ),
    "accounts.admin.sessions_revoke_reviewed": EventDefinition(
        "Reviewed session revocation completed", "sessions", "success", True
    ),
    "accounts.admin.sessions_revoke_denied": EventDefinition(
        "Session revocation rejected", "sessions", "denied", True
    ),
    "accounts.login_succeeded": EventDefinition(
        "Account sign-in succeeded", "sessions", "success", True
    ),
    "accounts.login_failed": EventDefinition(
        "Account sign-in rejected", "sessions", "denied", True
    ),
    "accounts.logout": EventDefinition("Account signed out", "sessions", "success", True),
    "accounts.password_changed": EventDefinition(
        "Account password changed", "credentials", "success", True
    ),
    "accounts.temporary_password_issued": EventDefinition(
        "Temporary password issued", "credentials", "success", True
    ),
    "accounts.staff_role.assign": EventDefinition(
        "Staff role assigned", "permissions", "success", False
    ),
}


ADMINISTRATIVE_ACTIONS = frozenset(EVENT_CATALOG)

SECURITY_ACTIONS = frozenset(
    action for action, definition in EVENT_CATALOG.items() if definition.security_event
)

EVENT_CATEGORIES = frozenset(definition.category for definition in EVENT_CATALOG.values())

EVENT_OUTCOMES = frozenset(definition.outcome for definition in EVENT_CATALOG.values())
