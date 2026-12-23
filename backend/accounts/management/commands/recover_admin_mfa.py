"""Complete explicitly authorized administrator MFA recovery."""

import sys
from getpass import getpass

from django.core.management.base import BaseCommand, CommandError
from django.views.decorators.debug import sensitive_variables
from rest_framework.exceptions import APIException

from accounts.capabilities import Role
from accounts.mfa import (
    MFAUnavailable,
    encrypt_secret,
    generate_secret,
)
from accounts.mfa_recovery import complete_authenticator_recovery
from accounts.models import AccountAuthorization, AdministratorMFA


class Command(BaseCommand):
    help = "Complete an authorized administrator authenticator recovery."

    def add_arguments(self, parser):
        parser.add_argument("username")

    @sensitive_variables()
    def handle(self, *args, **options):
        if not sys.stdin.isatty() or not sys.stdout.isatty():
            raise CommandError("Recovery requires a private interactive terminal.")

        state = (
            AccountAuthorization.objects.filter(
                account__username=options["username"],
                role=Role.SYSTEM_ADMIN,
            )
            .select_related("account")
            .first()
        )

        if state is None:
            raise CommandError("Authorized recovery unavailable.")

        if not AdministratorMFA.objects.filter(
            authorization=state,
            recovery_requested_at__isnull=False,
            confirmed_at__isnull=True,
            last_accepted_step__isnull=True,
        ).exists():
            raise CommandError("Authorized recovery unavailable.")

        self.stdout.write("Complete recovery only after verifying the account holder.")
        self.stdout.write(f"Administrator: {state.account.username}")

        try:
            reference = input("Operator identity and review reference: ").strip()

            confirmation = input("Type the exact administrator username to confirm: ").strip()
        except (EOFError, KeyboardInterrupt):
            raise CommandError("Recovery cancelled.") from None

        if (
            confirmation != state.account.username
            or not 10 <= len(reference) <= 150
            or any(ord(character) < 32 or ord(character) == 127 for character in reference)
        ):
            raise CommandError("Recovery review not confirmed.")

        secret = generate_secret()

        try:
            encrypt_secret(state.pk, secret)
        except MFAUnavailable:
            raise CommandError("MFA encryption unavailable.") from None

        self.stdout.write("Configure the replacement authenticator:")
        self.stdout.write(f"Account: {state.account.username}")
        self.stdout.write("Issuer: BIMS")
        self.stdout.write("Algorithm: SHA1")
        self.stdout.write("Digits: 6")
        self.stdout.write("Period: 30 seconds")
        self.stdout.write(f"Secret: {secret}")
        self.stdout.write("Keep this secret private. Never share it in logs or chat.")

        try:
            code = getpass("Replacement authenticator confirmation code: ").strip()
        except (EOFError, KeyboardInterrupt):
            raise CommandError("Recovery cancelled.") from None

        try:
            complete_authenticator_recovery(
                account_id=state.account_id,
                expected_revision=str(state.revision),
                secret=secret,
                code=code,
                operator_reference=reference,
            )
        except (APIException, MFAUnavailable):
            raise CommandError("Recovery could not complete. Review the recovery state.") from None

        self.stdout.write(
            self.style.SUCCESS(
                "Replacement authenticator confirmed. Previous sessions invalidated."
            )
        )
