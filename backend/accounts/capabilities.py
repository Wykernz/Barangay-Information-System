"""Explicit BIMS role policy.

This module defines policy only. It does not authenticate users,
persist grants, authorize record scopes, or replace legacy access
checks until the authorization integration is complete.
"""

from enum import StrEnum
from types import MappingProxyType


class Role(StrEnum):
    SYSTEM_ADMIN = "system_admin"
    BARANGAY_ADMIN = "barangay_admin"
    BARANGAY_STAFF = "barangay_staff"
    HEALTH_WORKER = "health_worker"


class Decision(StrEnum):
    ALLOWED = "allowed"
    RESTRICTED = "restricted"
    DENIED = "denied"


class Capability(StrEnum):
    ACCOUNT_CREATE = "account.create"
    ACCOUNT_ASSIGN_ROLE = "account.assign_role"
    ACCOUNT_DEACTIVATE = "account.deactivate"
    ACCOUNT_RECOVER = "account.recover"
    SESSION_REVOKE = "session.revoke"
    SECURITY_MANAGE = "security.manage"
    SECURITY_EVENTS_VIEW = "security.events.view"
    SECURITY_DASHBOARD_VIEW = "security.dashboard.view"
    ADMINISTRATIVE_AUDIT_VIEW = "audit.administrative.view"
    AUDIT_VIEW = "audit.view"
    AUDIT_MODIFY = "audit.modify"

    RESIDENT_VIEW = "resident.view"
    RESIDENT_CREATE = "resident.create"
    RESIDENT_UPDATE = "resident.update"
    RESIDENT_VERIFY = "resident.verify"
    RESIDENT_ARCHIVE = "resident.archive"
    RESIDENT_RESTORE = "resident.restore"
    RESIDENT_SENSITIVE_VIEW = "resident.sensitive.view"
    RESIDENT_SENSITIVE_UPDATE = "resident.sensitive.update"
    RESIDENT_HISTORY_VIEW = "resident.history.view"
    RESIDENT_PHOTO_VIEW = "resident.photo.view"

    HOUSEHOLD_MANAGE = "household.manage"
    FAMILY_MANAGE = "family.manage"
    MEMBERSHIP_TRANSFER = "membership.transfer"
    HOUSING_MANAGE = "housing.manage"
    HOUSING_ARCHIVE = "housing.archive"
    HOUSING_RESTORE = "housing.restore"
    REGISTRY_DELETE = "registry.delete"

    FORM_VIEW = "form.view"
    FORM_DRAFT_MANAGE = "form.draft.manage"
    FORM_ACTIVATE = "form.activate"
    FORM_ARCHIVE = "form.archive"
    FORM_CLASSIFY = "form.classify"

    GIS_VIEW = "gis.view"
    GIS_CAPTURE = "gis.capture"
    GIS_CORRECT = "gis.correct"
    GIS_BOUNDARY_APPROVE = "gis.boundary.approve"
    OFFLINE_PREPARE = "offline.prepare"
    OFFLINE_SYNC = "offline.sync"

    HEALTH_VIEW = "health.view"
    HEALTH_CREATE = "health.create"
    HEALTH_UPDATE = "health.update"
    HEALTH_LOOKUP = "health.lookup"
    HEALTH_REPORT = "health.report"
    HEALTH_EXPORT = "health.export"

    SOCIAL_ASSISTANCE_MANAGE = "social_assistance.manage"
    DASHBOARD_VIEW = "dashboard.view"
    REPORT_GENERATE = "report.generate"
    RESIDENT_EXPORT = "resident.export"


# Role-only capabilities must not be stored as individual grants.
GRANT_STORAGE_CAPABILITIES = tuple(
    capability for capability in Capability if capability != Capability.ADMINISTRATIVE_AUDIT_VIEW
)


C = Capability

_SYSTEM_ALLOWED = frozenset(
    {
        C.ACCOUNT_CREATE,
        C.ACCOUNT_ASSIGN_ROLE,
        C.ACCOUNT_DEACTIVATE,
        C.ACCOUNT_RECOVER,
        C.SESSION_REVOKE,
        C.SECURITY_MANAGE,
        C.SECURITY_EVENTS_VIEW,
        C.SECURITY_DASHBOARD_VIEW,
        C.ADMINISTRATIVE_AUDIT_VIEW,
    }
)

_OPERATIONAL = frozenset(
    {
        C.RESIDENT_VIEW,
        C.RESIDENT_CREATE,
        C.RESIDENT_UPDATE,
        C.HOUSEHOLD_MANAGE,
        C.FAMILY_MANAGE,
        C.MEMBERSHIP_TRANSFER,
        C.HOUSING_MANAGE,
        C.FORM_VIEW,
        C.FORM_DRAFT_MANAGE,
        C.GIS_VIEW,
        C.GIS_CAPTURE,
        C.GIS_CORRECT,
        C.SOCIAL_ASSISTANCE_MANAGE,
        C.DASHBOARD_VIEW,
        C.REPORT_GENERATE,
        C.RESIDENT_HISTORY_VIEW,
        C.RESIDENT_PHOTO_VIEW,
    }
)

_HEALTH_RESTRICTED = frozenset(
    {
        C.HEALTH_VIEW,
        C.HEALTH_CREATE,
        C.HEALTH_UPDATE,
        C.HEALTH_REPORT,
        C.HEALTH_EXPORT,
    }
)

_SENSITIVE_RESTRICTED = frozenset(
    {
        C.RESIDENT_SENSITIVE_VIEW,
        C.RESIDENT_SENSITIVE_UPDATE,
    }
)

_FIELD_RESTRICTED = frozenset(
    {
        C.OFFLINE_PREPARE,
        C.OFFLINE_SYNC,
        C.RESIDENT_EXPORT,
    }
)

_ADMIN_ALLOWED = _OPERATIONAL | frozenset(
    {
        C.AUDIT_VIEW,
        C.RESIDENT_VERIFY,
        C.RESIDENT_ARCHIVE,
        C.RESIDENT_RESTORE,
        C.HOUSING_ARCHIVE,
        C.HOUSING_RESTORE,
        C.FORM_ACTIVATE,
        C.FORM_ARCHIVE,
    }
)

_ADMIN_RESTRICTED = (
    _HEALTH_RESTRICTED
    | _SENSITIVE_RESTRICTED
    | _FIELD_RESTRICTED
    | frozenset(
        {
            C.HEALTH_LOOKUP,
            C.FORM_CLASSIFY,
            C.GIS_BOUNDARY_APPROVE,
        }
    )
)

_STAFF_RESTRICTED = (
    _OPERATIONAL | _SENSITIVE_RESTRICTED | _FIELD_RESTRICTED | frozenset({C.AUDIT_VIEW})
)

_WORKER_RESTRICTED = (
    _HEALTH_RESTRICTED
    | _SENSITIVE_RESTRICTED
    | frozenset(
        {
            C.RESIDENT_VIEW,
            C.RESIDENT_PHOTO_VIEW,
        }
    )
)

ROLE_ALLOWED = MappingProxyType(
    {
        Role.SYSTEM_ADMIN: _SYSTEM_ALLOWED,
        Role.BARANGAY_ADMIN: _ADMIN_ALLOWED,
        Role.BARANGAY_STAFF: frozenset(),
        Role.HEALTH_WORKER: frozenset({C.HEALTH_LOOKUP}),
    }
)

ROLE_RESTRICTED = MappingProxyType(
    {
        Role.SYSTEM_ADMIN: frozenset({C.AUDIT_VIEW}),
        Role.BARANGAY_ADMIN: _ADMIN_RESTRICTED,
        Role.BARANGAY_STAFF: _STAFF_RESTRICTED,
        Role.HEALTH_WORKER: _WORKER_RESTRICTED,
    }
)


def policy_decision(
    role: Role | str,
    capability: Capability | str,
) -> Decision:
    """Classify policy without authorizing an actual request."""
    try:
        resolved_role = Role(role)
        resolved_capability = Capability(capability)
    except (ValueError, TypeError):
        return Decision.DENIED

    if resolved_capability in ROLE_ALLOWED[resolved_role]:
        return Decision.ALLOWED

    if resolved_capability in ROLE_RESTRICTED[resolved_role]:
        return Decision.RESTRICTED

    return Decision.DENIED
