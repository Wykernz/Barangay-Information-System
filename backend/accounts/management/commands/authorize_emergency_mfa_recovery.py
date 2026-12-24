"""Authorize emergency recovery through a trusted server operator."""

import sys

from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.views.decorators.debug import sensitive_variables
from rest_framework.exceptions import APIException

from accounts.capabilities import Role
from accounts.mfa_recovery import authorize_emergency_recovery
from accounts.models import AccountAuthorization


class Command(BaseCommand):
    help = "Authorize emergency MFA recovery when no other ready admin exists."

    def add_arguments(self, parser):
        parser.add_argument("username")

    @sensitive_variables()
    def handle(self, *args, **options):
        if not sys.stdin.isatty() or not sys.stdout.isatty():
            raise CommandError("Emergency recovery requires a private interactive terminal.")

        state = (
            AccountAuthorization.objects.filter(
                account__username=options["username"],
                role=Role.SYSTEM_ADMIN,
            )
            .select_related("account")
            .first()
        )

        if state is None:
            raise CommandError("Emergency recovery unavailable.")

        self.stdout.write(
            self.style.WARNING(
                "Emergency recovery invalidates the current authenticator and existing sessions."
            )
        )

        self.stdout.write(
            "Verify the account holder through the approved external "
            "identity verification procedure before continuing."
        )

        self.stdout.write(f"Administrator: {state.account.username}")

        try:
            reference = input("Operator identity and review reference: ").strip()

            reason = input("Emergency recovery justification: ").strip()

            confirmation = input(f"Type AUTHORIZE {state.account.username} to confirm: ").strip()
        except (EOFError, KeyboardInterrupt):
            raise CommandError("Recovery cancelled.") from None

        if confirmation != f"AUTHORIZE {state.account.username}":
            raise CommandError("Recovery review not confirmed.")

        try:
            authorize_emergency_recovery(
                account_id=state.account_id,
                expected_revision=str(state.revision),
                reason=reason,
                operator_reference=reference,
                review_confirmed=True,
            )
        except (APIException, ValidationError) as error:
            raise CommandError(str(error)) from None

        self.stdout.write(
            self.style.SUCCESS(
                "Emergency recovery authorized. Replacement enrollment is still required."
            )
        )
