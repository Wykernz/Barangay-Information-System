"""First-role business denials; only the API writes after mutation rollback."""

from django.db import transaction
from rest_framework.exceptions import APIException

from audit.services import record_event

from .models import User


class InitialRoleDenied(APIException):
    status_code = 403
    default_detail = "Account setup is unavailable."

    def __init__(self, category: str, *, target: User | None = None) -> None:
        if category not in {"target_unavailable", "target_ineligible", "stale_revision"}:
            raise ValueError("Invalid initial-role denial category.")
        self.category = category
        self.target = target
        self.status_code = 409 if category == "stale_revision" else 403
        super().__init__(
            "Account setup changed. Refresh and review."
            if self.status_code == 409
            else self.default_detail
        )


@transaction.atomic
def record_initial_role_denial(*, actor: User, denial: InitialRoleDenied) -> None:
    record_event(
        action="accounts.admin.initial_role_assignment_denied",
        actor=actor,
        target=denial.target if denial.target is not None else actor,
        metadata={
            "category": denial.category,
            "target_attribution": "target" if denial.target is not None else "issuer",
        },
    )
