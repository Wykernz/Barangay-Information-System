"""Durable permission-change denials after mutation rollback."""

from django.db import transaction
from rest_framework.exceptions import APIException

from audit.services import record_event

CONFLICT_CATEGORIES = frozenset(
    {
        "stale_revision",
        "already_assigned",
        "broader_permission_exists",
        "not_assigned",
    }
)

DENIAL_CATEGORIES = CONFLICT_CATEGORIES | frozenset(
    {
        "target_unavailable",
        "target_ineligible",
        "revision_unavailable",
        "unsupported_permission",
        "existing_grants_require_review",
        "record_unavailable",
        "mfa_rejected",
    }
)


class GrantDenied(APIException):
    status_code = 403

    def __init__(self, category, *, target=None):
        if category not in DENIAL_CATEGORIES:
            raise ValueError("Invalid permission denial category.")

        self.category = category
        self.target = target

        if category in CONFLICT_CATEGORIES:
            self.status_code = 409
            detail = "Permission state changed. Refresh and review."
        elif category == "mfa_rejected":
            detail = "Authenticator verification rejected."
        else:
            detail = "Permission change is unavailable."

        super().__init__(detail)


@transaction.atomic
def record_grant_denial(*, actor, denial, operation):
    if operation not in {"grant", "revoke"}:
        raise ValueError("Invalid permission operation.")

    record_event(
        action="accounts.admin.capability_change_denied",
        actor=actor,
        target=denial.target if denial.target is not None else actor,
        metadata={
            "operation": operation,
            "category": denial.category,
            "target_attribution": ("target" if denial.target is not None else "issuer"),
            "outcome": "denied",
        },
    )


@transaction.atomic
def record_resident_lookup(*, actor, status_code):
    """Record a lookup outcome without resident identification data."""
    outcomes = {
        200: "resolved",
        400: "invalid_request",
        403: "denied",
        404: "unavailable",
        409: "conflict",
    }

    if status_code not in outcomes:
        raise ValueError("Invalid resident lookup outcome.")

    record_event(
        action="accounts.admin.resident_permission_lookup",
        actor=actor,
        target=actor,
        metadata={
            "capability": "resident.view",
            "resource": "resident",
            "outcome": outcomes[status_code],
            "status_code": status_code,
            "target_attribution": "issuer",
        },
    )
