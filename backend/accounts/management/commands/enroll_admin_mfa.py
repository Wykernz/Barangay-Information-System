"""Enroll administrator MFA through a trusted local operator."""

import sys
from getpass import getpass

from django.core.management.base import BaseCommand, CommandError

from accounts.administrator_identities import administrator_enrollment_eligible
from accounts.capabilities import Role
from accounts.lifecycle import authenticated_access_allowed
from accounts.mfa import (
    MFAUnavailable,
    encrypt_secret,
    enroll_administrator,
    generate_secret,
)
from accounts.models import AccountAuthorization, AdministratorMFA


class Command(BaseCommand):
    help = "Enroll an eligible managed system administrator authenticator."

    def add_arguments(self, parser):
        parser.add_argument("username")

    def handle(self, *args, **options):
        if not sys.stdin.isatty() or not sys.stdout.isatty():
            raise CommandError("Enrollment requires a private interactive terminal.")

        state = (
            AccountAuthorization.objects.filter(
                account__username=options["username"],
                role=Role.SYSTEM_ADMIN,
            )
            .select_related("account")
            .first()
        )

        if state is None:
            raise CommandError("Eligible administrator unavailable.")

        existing_eligible = (
            authenticated_access_allowed(state.account, state)
            and state.account.has_usable_password()
        )

        pending_eligible = administrator_enrollment_eligible(state.account, state)

        if not (existing_eligible or pending_eligible):
            raise CommandError("Eligible administrator unavailable.")

        if AdministratorMFA.objects.filter(
            authorization=state,
        ).exists():
            raise CommandError("Authenticator already enrolled. Recovery review required.")

        secret = generate_secret()

        try:
            # Validate encryption availability before displaying the secret.
            encrypt_secret(state.pk, secret)
        except MFAUnavailable:
            raise CommandError("MFA encryption unavailable.") from None

        self.stdout.write("Configure a time-based authenticator with these settings:")
        self.stdout.write(f"Account: {state.account.username}")
        self.stdout.write("Issuer: BIMS")
        self.stdout.write("Algorithm: SHA1")
        self.stdout.write("Digits: 6")
        self.stdout.write("Period: 30 seconds")
        self.stdout.write(f"Secret: {secret}")
        self.stdout.write("Keep this secret private. Do not copy it into logs or chat.")

        try:
            code = getpass("Authenticator confirmation code: ").strip()
        except (EOFError, KeyboardInterrupt):
            raise CommandError("Enrollment cancelled.") from None

        try:
            enrolled = enroll_administrator(
                account_id=state.account_id,
                expected_revision=state.revision,
                secret=secret,
                code=code,
            )
        except MFAUnavailable:
            raise CommandError("MFA encryption unavailable.") from None

        if not enrolled:
            raise CommandError("Enrollment failed. No credential was created.")

        self.stdout.write(
            self.style.SUCCESS("Authenticator enrolled. Previous sessions invalidated.")
        )
