"""Regression tests for persistent account lifecycle classification."""

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone

from accounts.admin_services import (
    change_account_role,
    deactivate_account,
)
from accounts.models import AccountAuthorization, Role

pytestmark = pytest.mark.django_db

User = get_user_model()


@pytest.fixture
def actor():
    user = User.objects.create_user(
        username="synthetic-lifecycle-admin",
        password="Synthetic-Lifecycle-Admin-2026!",
        is_active=True,
    )
    AccountAuthorization.objects.create(
        account=user,
        role=Role.SYSTEM_ADMIN,
    )
    return user


@pytest.fixture
def target():
    user = User.objects.create_user(
        username="synthetic-lifecycle-staff",
        password="Synthetic-Lifecycle-Staff-2026!",
        is_active=True,
    )
    AccountAuthorization.objects.create(
        account=user,
        role=Role.BARANGAY_STAFF,
    )
    return user


def test_active_account_has_no_inactive_reason(target):
    state = target.authorization_state

    assert state.inactive_reason is None
    assert state.inactive_since is None


def test_pending_activation_has_no_inactive_reason(target):
    target.is_active = False
    target.set_unusable_password()
    target.save(update_fields=["is_active", "password"])

    state = target.authorization_state
    state.initial_activation_pending = True
    state.save(update_fields=["initial_activation_pending"])
    state.refresh_from_db()

    assert state.initial_activation_pending
    assert state.inactive_reason is None
    assert state.inactive_since is None


def test_deactivation_records_lifecycle_reason(actor, target):
    before = timezone.now()

    deactivate_account(
        actor=actor,
        account_id=target.pk,
    )

    target.refresh_from_db()
    state = target.authorization_state
    state.refresh_from_db()

    assert not target.is_active
    assert state.inactive_reason == "deactivated"
    assert before <= state.inactive_since <= timezone.now()


def test_role_change_records_lifecycle_reason(actor, target):
    before = timezone.now()

    change_account_role(
        actor=actor,
        account_id=target.pk,
        role=Role.HEALTH_WORKER,
    )

    target.refresh_from_db()
    state = target.authorization_state
    state.refresh_from_db()

    assert not target.is_active
    assert state.role == Role.HEALTH_WORKER
    assert state.inactive_reason == "role_changed"
    assert before <= state.inactive_since <= timezone.now()


def test_deactivation_clears_initial_activation_eligibility(actor, target):
    target.is_active = False
    target.set_unusable_password()
    target.save(update_fields=["is_active", "password"])

    state = target.authorization_state
    state.initial_activation_pending = True
    state.save(update_fields=["initial_activation_pending"])

    deactivate_account(
        actor=actor,
        account_id=target.pk,
    )

    target.refresh_from_db()
    state.refresh_from_db()

    assert not target.is_active
    assert not state.initial_activation_pending
    assert state.inactive_reason == "deactivated"
    assert state.inactive_since is not None


def test_same_role_preserves_lifecycle_state(actor, target):
    state = target.authorization_state
    original_revision = state.revision

    change_account_role(
        actor=actor,
        account_id=target.pk,
        role=Role.BARANGAY_STAFF,
    )

    target.refresh_from_db()
    state.refresh_from_db()

    assert target.is_active
    assert state.revision == original_revision
    assert state.inactive_reason is None
    assert state.inactive_since is None


@pytest.mark.parametrize(
    "reason,has_timestamp,pending,valid",
    [
        (None, False, False, True),
        (None, True, False, False),
        ("review_required", False, False, True),
        ("review_required", True, False, False),
        ("deactivated", True, False, True),
        ("deactivated", False, False, False),
        ("role_changed", True, False, True),
        ("role_changed", False, False, False),
        ("unknown", False, False, False),
        ("unknown", True, False, False),
        (None, False, True, True),
        ("deactivated", True, True, False),
        ("role_changed", True, True, False),
        ("review_required", False, True, False),
    ],
)
def test_lifecycle_database_constraints(target, reason, has_timestamp, pending, valid):
    from django.db import IntegrityError, transaction

    target.is_active = False
    target.save(update_fields=["is_active"])

    state = target.authorization_state

    values = {
        "inactive_reason": reason,
        "inactive_since": timezone.now() if has_timestamp else None,
        "initial_activation_pending": pending,
    }

    queryset = AccountAuthorization.objects.filter(pk=state.pk)

    if valid:
        queryset.update(**values)
        state.refresh_from_db()

        assert state.inactive_reason == reason
        assert state.inactive_since == values["inactive_since"]
        assert state.initial_activation_pending is pending
    else:
        with pytest.raises(IntegrityError):
            with transaction.atomic():
                queryset.update(**values)

        state.refresh_from_db()

        assert state.inactive_reason is None
        assert state.inactive_since is None
        assert not state.initial_activation_pending


def test_lifecycle_migration_preserves_existing_accounts():
    from django.contrib.auth.hashers import make_password
    from django.db import connection
    from django.db.migrations.executor import MigrationExecutor

    previous = [("accounts", "0006_initial_activation_pending")]

    executor = MigrationExecutor(connection)
    executor.migrate(previous)

    records = []

    try:
        apps = executor.loader.project_state(previous).apps

        old_user = apps.get_model("accounts", "User")
        old_state = apps.get_model("accounts", "AccountAuthorization")

        scenarios = [
            (
                "active-staff",
                True,
                Role.BARANGAY_STAFF,
                False,
                7,
                None,
            ),
            (
                "inactive-staff",
                False,
                Role.BARANGAY_STAFF,
                False,
                12,
                "review_required",
            ),
            (
                "pending-staff",
                False,
                Role.HEALTH_WORKER,
                True,
                3,
                None,
            ),
            (
                "inactive-admin",
                False,
                Role.SYSTEM_ADMIN,
                False,
                9,
                "review_required",
            ),
            (
                "legacy-active",
                True,
                None,
                False,
                None,
                None,
            ),
            (
                "legacy-inactive",
                False,
                None,
                False,
                None,
                None,
            ),
        ]

        for name, active, role, pending, revision, reason in scenarios:
            password = make_password(None if pending else "Synthetic-Migration-Passphrase-2026!")

            user = old_user.objects.create(
                username=f"synthetic-migration-{name}",
                password=password,
                is_active=active,
            )

            if role is not None:
                old_state.objects.create(
                    account_id=user.pk,
                    role=role,
                    revision=revision,
                    initial_activation_pending=pending,
                )

            records.append(
                (
                    user.pk,
                    password,
                    active,
                    role,
                    pending,
                    revision,
                    reason,
                )
            )

    finally:
        with connection.cursor() as cursor:
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")

        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())

    assert len(records) == 6

    for pk, password, active, role, pending, revision, reason in records:
        user = User.objects.get(pk=pk)

        assert user.password == password
        assert user.is_active is active
        assert not user.password_change_required
        assert user.temporary_password_issued_at is None
        assert user.temporary_password_expires_at is None
        assert user.password_changed_at is None

        if role is None:
            assert not AccountAuthorization.objects.filter(account_id=pk).exists()
            continue

        state = AccountAuthorization.objects.get(account_id=pk)

        assert state.role == role
        assert state.revision == revision
        assert state.initial_activation_pending is pending
        assert state.inactive_reason == reason
        assert state.inactive_since is None

        if pending:
            assert not user.has_usable_password()


@pytest.mark.parametrize(
    "operation",
    ["role_change", "deactivation"],
)
def test_historical_inactive_account_remains_under_review(actor, target, operation):
    target.is_active = False
    target.save(update_fields=["is_active"])

    state = target.authorization_state
    state.inactive_reason = "review_required"
    state.save(update_fields=["inactive_reason"])

    original_password = target.password
    original_revision = state.revision

    if operation == "role_change":
        change_account_role(
            actor=actor,
            account_id=target.pk,
            role=Role.HEALTH_WORKER,
        )
    else:
        deactivate_account(
            actor=actor,
            account_id=target.pk,
        )

    target.refresh_from_db()
    state.refresh_from_db()

    assert not target.is_active
    assert not state.initial_activation_pending
    assert state.inactive_reason == "review_required"
    assert state.inactive_since is None
    assert state.revision == original_revision + 1
    assert target.password == original_password


@pytest.mark.parametrize(
    "reason",
    ["deactivated", "role_changed", "review_required"],
)
def test_activation_denies_inconsistent_active_account(actor, target, reason):
    from rest_framework.exceptions import PermissionDenied

    from accounts.activation import issue_activation

    state = target.authorization_state

    state.inactive_reason = reason
    state.inactive_since = None if reason == "review_required" else timezone.now()
    state.save(update_fields=["inactive_reason", "inactive_since"])

    original_password = target.password
    original_revision = state.revision
    original_timestamp = state.inactive_since

    assert target.is_active

    with pytest.raises(PermissionDenied):
        issue_activation(
            actor=actor,
            account_id=target.pk,
        )

    target.refresh_from_db()
    state.refresh_from_db()

    assert target.is_active
    assert target.password == original_password
    assert state.revision == original_revision
    assert state.inactive_reason == reason
    assert state.inactive_since == original_timestamp
    assert not state.initial_activation_pending


@pytest.mark.parametrize(
    "reason,pending",
    [
        ("deactivated", False),
        ("role_changed", False),
        ("review_required", False),
        (None, True),
    ],
)
def test_principal_denies_inconsistent_lifecycle(target, reason, pending):
    from accounts.principal_loader import load_principal

    assert target.is_active
    assert load_principal(target) is not None

    state = target.authorization_state

    state.inactive_reason = reason
    state.inactive_since = timezone.now() if reason in ("deactivated", "role_changed") else None
    state.initial_activation_pending = pending

    state.save(
        update_fields=[
            "inactive_reason",
            "inactive_since",
            "initial_activation_pending",
        ]
    )

    assert load_principal(target) is None


@pytest.mark.parametrize(
    "reason,pending",
    [
        ("deactivated", False),
        ("role_changed", False),
        ("review_required", False),
        (None, True),
    ],
)
def test_direct_session_binding_denies_inconsistent_lifecycle(target, reason, pending):
    from django.test import RequestFactory

    from accounts.session_security import (
        SESSION_REVISION_KEY,
        authorization_session_is_valid,
        bind_authorization_session,
    )
    from accounts.test_admin_security import SyntheticSession

    request = RequestFactory().get("/synthetic/")
    request.user = target
    request.session = SyntheticSession()

    assert bind_authorization_session(request)
    assert authorization_session_is_valid(request)

    state = target.authorization_state
    state.inactive_reason = reason
    state.inactive_since = timezone.now() if reason in ("deactivated", "role_changed") else None
    state.initial_activation_pending = pending

    state.save(
        update_fields=[
            "inactive_reason",
            "inactive_since",
            "initial_activation_pending",
        ]
    )

    assert not authorization_session_is_valid(request)
    assert not bind_authorization_session(request)
    assert SESSION_REVISION_KEY not in request.session
    assert not authorization_session_is_valid(request)


def test_activation_denies_active_pending_account(actor, target):
    from rest_framework.exceptions import PermissionDenied

    from accounts.activation import issue_activation

    state = target.authorization_state
    state.initial_activation_pending = True
    state.save(update_fields=["initial_activation_pending"])

    original_password = target.password
    original_revision = state.revision

    with pytest.raises(PermissionDenied):
        issue_activation(actor=actor, account_id=target.pk)

    target.refresh_from_db()
    state.refresh_from_db()

    assert target.is_active
    assert target.password == original_password
    assert state.revision == original_revision
    assert state.initial_activation_pending


@pytest.mark.parametrize("active", [True, False])
def test_mfa_lifecycle_migration_preservation(active, monkeypatch):
    from cryptography.fernet import Fernet
    from django.contrib.auth.hashers import make_password
    from django.db import connection
    from django.db.migrations.executor import MigrationExecutor

    from accounts.mfa import decrypt_secret, encrypt_secret, generate_secret
    from accounts.models import AdministratorMFA

    monkeypatch.setenv(
        "BIMS_MFA_ENCRYPTION_KEY",
        Fernet.generate_key().decode(),
    )

    previous = [("accounts", "0006_initial_activation_pending")]

    executor = MigrationExecutor(connection)
    executor.migrate(previous)

    try:
        apps = executor.loader.project_state(previous).apps

        old_user = apps.get_model("accounts", "User")
        old_state = apps.get_model("accounts", "AccountAuthorization")
        old_mfa = apps.get_model("accounts", "AdministratorMFA")

        password = make_password("Synthetic-MFA-Migration-Passphrase-2026!")

        user = old_user.objects.create(
            username="synthetic-mfa-migration-admin",
            password=password,
            is_active=active,
        )

        state = old_state.objects.create(
            account_id=user.pk,
            role=Role.SYSTEM_ADMIN,
            revision=17,
            initial_activation_pending=False,
        )

        secret = generate_secret()
        encrypted = encrypt_secret(state.pk, secret)

        credential = old_mfa.objects.create(
            authorization_id=state.pk,
            encrypted_secret=encrypted,
            confirmed_at=timezone.now(),
            last_accepted_step=60000000,
        )

        credential.refresh_from_db()

        account_id = user.pk
        authorization_id = state.pk
        credential_id = credential.pk
        confirmed_at = credential.confirmed_at
        created_at = credential.created_at
        accepted_step = credential.last_accepted_step

    finally:
        with connection.cursor() as cursor:
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")

        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())

    user = User.objects.get(pk=account_id)
    state = AccountAuthorization.objects.get(pk=authorization_id)
    credential = AdministratorMFA.objects.get(pk=credential_id)

    assert user.password == password
    assert user.is_active is active
    assert state.account_id == account_id
    assert state.role == Role.SYSTEM_ADMIN
    assert state.revision == 17
    assert not state.initial_activation_pending
    assert state.inactive_reason == (None if active else "review_required")
    assert state.inactive_since is None

    assert credential.authorization_id == authorization_id
    assert bytes(credential.encrypted_secret) == encrypted
    assert credential.confirmed_at == confirmed_at
    assert credential.created_at == created_at
    assert credential.last_accepted_step == accepted_step

    assert (
        decrypt_secret(
            authorization_id,
            credential.encrypted_secret,
        )
        == secret
    )
