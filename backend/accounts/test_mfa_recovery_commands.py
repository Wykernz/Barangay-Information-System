"""Trusted operator MFA recovery command acceptance."""

import io
from importlib import import_module
from types import SimpleNamespace
from unittest.mock import patch

import pyotp
import pytest
from django.apps import apps
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import connection

from accounts.mfa import decrypt_secret, generate_secret
from accounts.test_mfa_recovery import (
    REASON,
    REFERENCE,
    authorize,
    credential_for,
    environment,
    issuer,
    recovery_target,
    snapshot,
)
from audit.models import AuditEvent

__all__ = ["environment", "issuer", "recovery_target"]

pytestmark = pytest.mark.django_db

EMERGENCY = "authorize_emergency_mfa_recovery"
RECOVER = "recover_admin_mfa"

MODULE = "accounts.management.commands.recover_admin_mfa"


@pytest.fixture
def private_terminal():
    with (
        patch("sys.stdin.isatty", return_value=True),
        patch("sys.stdout.isatty", return_value=True),
    ):
        yield


def invoke(command, state, answers=(), code=None):
    output = io.StringIO()
    errors = io.StringIO()

    with (
        patch("builtins.input", side_effect=answers),
        patch(f"{MODULE}.getpass", return_value=code),
    ):
        call_command(
            command,
            state.account.username,
            stdout=output,
            stderr=errors,
            no_color=True,
        )

    return output.getvalue(), errors.getvalue()


@pytest.mark.parametrize("command", [EMERGENCY, RECOVER])
@pytest.mark.parametrize("stream", ["stdin", "stdout"])
def test_noninteractive_terminal_denied(
    issuer, recovery_target, command, stream
):
    state, _ = recovery_target
    before = snapshot(state)

    with (
        patch("sys.stdin.isatty", return_value=True),
        patch("sys.stdout.isatty", return_value=True),
        patch(f"sys.{stream}.isatty", return_value=False),
        pytest.raises(CommandError, match="interactive terminal"),
    ):
        invoke(command, state)

    assert snapshot(state) == before


def test_replacement_requires_pending_recovery(
    private_terminal, issuer, recovery_target
):
    state, _ = recovery_target
    before = snapshot(state)

    with (
        patch(f"{MODULE}.generate_secret") as generator,
        pytest.raises(CommandError, match="unavailable"),
    ):
        invoke(RECOVER, state)

    generator.assert_not_called()
    assert snapshot(state) == before


@pytest.mark.parametrize(
    "reference, confirmation",
    [
        (REFERENCE, "wrong-account"),
        ("short", None),
        ("Invalid\noperator reference", None),
    ],
)
def test_replacement_review_required(
    private_terminal,
    issuer,
    recovery_target,
    reference,
    confirmation,
):
    state, _ = recovery_target
    authorize(issuer, state)
    before = snapshot(state)

    if confirmation is None:
        confirmation = state.account.username

    with (
        patch(f"{MODULE}.generate_secret") as generator,
        pytest.raises(CommandError, match="not confirmed"),
    ):
        invoke(RECOVER, state, [reference, confirmation])

    generator.assert_not_called()
    assert snapshot(state) == before


@pytest.mark.parametrize("exception", [EOFError, KeyboardInterrupt])
def test_replacement_review_cancellation(
    private_terminal, issuer, recovery_target, exception
):
    state, _ = recovery_target
    authorize(issuer, state)
    before = snapshot(state)

    with (
        patch("builtins.input", side_effect=exception),
        patch(f"{MODULE}.generate_secret") as generator,
        pytest.raises(CommandError, match="cancelled"),
    ):
        call_command(
            RECOVER,
            state.account.username,
            stdout=io.StringIO(),
        )

    generator.assert_not_called()
    assert snapshot(state) == before


def test_replacement_code_cancellation(
    private_terminal, issuer, recovery_target
):
    state, _ = recovery_target
    authorize(issuer, state)
    before = snapshot(state)

    with (
        patch(
            "builtins.input",
            side_effect=[REFERENCE, state.account.username],
        ),
        patch(f"{MODULE}.getpass", side_effect=KeyboardInterrupt),
        pytest.raises(CommandError, match="cancelled"),
    ):
        call_command(
            RECOVER,
            state.account.username,
            stdout=io.StringIO(),
        )

    assert snapshot(state) == before


def test_invalid_replacement_confirmation(
    private_terminal, issuer, recovery_target
):
    state, _ = recovery_target
    authorize(issuer, state)
    before = snapshot(state)

    with pytest.raises(CommandError, match="could not complete"):
        invoke(
            RECOVER,
            state,
            [REFERENCE, state.account.username],
            code="invalid",
        )

    assert snapshot(state) == before


def test_successful_operator_replacement(
    private_terminal, issuer, recovery_target
):
    state, previous = recovery_target
    authorize(issuer, state)
    revision = state.revision

    replacement = generate_secret()
    code = pyotp.TOTP(replacement).at(issuer[3][0])

    with patch(
        f"{MODULE}.generate_secret",
        return_value=replacement,
    ):
        output, errors = invoke(
            RECOVER,
            state,
            [REFERENCE, state.account.username],
            code=code,
        )

    state.refresh_from_db()
    credential = credential_for(state)

    assert state.revision == revision + 1
    assert credential.recovery_requested_at is None
    assert credential.confirmed_at is not None

    assert decrypt_secret(
        state.pk, credential.encrypted_secret
    ) == replacement

    assert "Replacement authenticator confirmed" in output
    assert output.count(replacement) == 1
    assert previous not in output
    assert replacement not in errors

    event = AuditEvent.objects.get(
        action="accounts.admin.mfa_recovery_completed"
    )

    assert event.actor_id is None
    assert event.metadata["operator_reference"] == REFERENCE
    assert replacement not in str(event.metadata)
    assert previous not in str(event.metadata)
    assert code not in str(event.metadata)


def test_emergency_requires_exact_confirmation(
    private_terminal, issuer
):
    state = issuer[1]
    before = snapshot(state)

    with pytest.raises(CommandError, match="not confirmed"):
        invoke(
            EMERGENCY,
            state,
            [REFERENCE, REASON, "AUTHORIZE wrong-account"],
        )

    assert snapshot(state) == before


def test_emergency_denied_when_other_admin_ready(
    private_terminal, issuer, recovery_target
):
    state, _ = recovery_target
    before = snapshot(state)

    with pytest.raises(CommandError):
        invoke(
            EMERGENCY,
            state,
            [
                REFERENCE,
                REASON,
                f"AUTHORIZE {state.account.username}",
            ],
        )

    assert snapshot(state) == before


def test_emergency_operator_success(
    private_terminal, issuer
):
    state = issuer[1]
    revision = state.revision

    output, errors = invoke(
        EMERGENCY,
        state,
        [
            REFERENCE,
            REASON,
            f"AUTHORIZE {state.account.username}",
        ],
    )

    state.refresh_from_db()
    credential = credential_for(state)

    assert state.revision == revision + 1
    assert credential.recovery_requested_at is not None
    assert credential.confirmed_at is None
    assert credential.last_accepted_step is None

    assert "Emergency recovery authorized" in output
    assert "Secret:" not in output
    assert not errors

    event = AuditEvent.objects.get(
        action="accounts.admin.mfa_emergency_recovery_authorized"
    )

    assert event.actor_id is None
    assert event.metadata["operator_reference"] == REFERENCE


def test_migration_reverse_guard(
    issuer, recovery_target
):
    state, _ = recovery_target

    migration = import_module(
        "accounts.migrations.0010_admin_mfa_recovery"
    )

    editor = SimpleNamespace(connection=connection)

    migration.guard_reverse(apps, editor)

    authorize(issuer, state)
    before = snapshot(state)

    with pytest.raises(
        RuntimeError,
        match="Pending authenticator recovery prevents reversal",
    ):
        migration.guard_reverse(apps, editor)

    assert snapshot(state) == before
