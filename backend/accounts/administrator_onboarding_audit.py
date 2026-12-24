"""Durable administrator onboarding business denials."""

from django.db import transaction
from rest_framework.exceptions import APIException

from audit.services import record_event

from .models import User


class AdministratorOnboardingDenied(APIException):
    status_code = 403

    def __init__(self, category, *, target=None):
        messages = {
            "mfa_rejected": "Authenticator verification rejected.",
            "target_unavailable": "Administrator onboarding unavailable.",
            "target_ineligible": "Administrator onboarding unavailable.",
            "stale_revision": "Authorization revision changed. Refresh and review.",
        }

        if category not in messages:
            raise ValueError("Invalid administrator onboarding denial.")

        self.category = category
        self.target = target
        self.status_code = 409 if category == "stale_revision" else 403

        super().__init__(messages[category])


@transaction.atomic
def record_administrator_onboarding_denial(
    *, actor: User, denial: AdministratorOnboardingDenied, operation: str
):
    actions = {
        "identity": "accounts.admin.administrator_identity_denied",
        "credentials": "accounts.admin.administrator_credentials_denied",
    }

    if operation not in actions:
        raise ValueError("Invalid administrator onboarding operation.")

    record_event(
        action=actions[operation],
        actor=actor,
        target=denial.target if denial.target is not None else actor,
        metadata={
            "category": denial.category,
            "target_attribution": ("target" if denial.target is not None else "issuer"),
        },
    )
