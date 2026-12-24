"""Expected reactivation denials, recorded only after mutation rollback."""

from typing import Literal

from django.db import transaction
from rest_framework.exceptions import PermissionDenied

from audit.services import record_event

from .models import User

DenialCategory = Literal["mfa_rejected", "target_ineligible", "target_unavailable"]


class ReactivationDenied(PermissionDenied):
    """Trusted service outcome; never construct from request/exception text."""

    def __init__(self, category: DenialCategory, *, target: User | None = None) -> None:
        if category not in {"mfa_rejected", "target_ineligible", "target_unavailable"}:
            raise ValueError("Invalid reactivation denial category.")
        self.category = category
        self.target = target
        super().__init__(
            "Authenticator verification failed."
            if category == "mfa_rejected"
            else "Account is not eligible for reactivation."
        )


@transaction.atomic
def record_reactivation_denial(*, actor: User, denial: ReactivationDenied) -> None:
    """The API calls this after execute_service's atomic block has exited.

    AuditEvent requires a real target. Unresolved/disallowed targets are anchored
    to the verified issuer, explicitly labeled; no submitted ID is persisted.
    Existing audit context supplies the request correlation identifier.
    """
    record_event(
        action="accounts.admin.reactivate_denied",
        actor=actor,
        target=denial.target if denial.target is not None else actor,
        metadata={
            "category": denial.category,
            "target_attribution": "target" if denial.target is not None else "issuer",
        },
    )
