"""Synthetic credential issuance, API restriction and session regression tests."""

import time
from datetime import timedelta

import pyotp
import pytest
from cryptography.fernet import Fernet
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.test import Client, RequestFactory
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from accounts.activation import complete_activation, issue_activation
from accounts.capabilities import Role
from accounts.credentials import change_password
from accounts.mfa import enroll_administrator, generate_secret
from accounts.models import AccountAuthorization, AdministratorMFA, User
from accounts.test_admin_http import login_account
from accounts.test_mfa_http import post, verify
from audit.models import AuditEvent

pytestmark = pytest.mark.django_db
CHANGE = "/api/v1/auth/password-change/"
NEW = "Synthetic-Permanent-Passphrase-2026!"


class PasswordChangeRecorder:
    changed = []

    def validate(self, password, user=None):
        return None

    def password_changed(self, password, user=None):
        self.changed.append(password)


@pytest.fixture(autouse=True)
def environment(settings, monkeypatch):
    settings.ROOT_URLCONF = "accounts.test_admin_http"
    monkeypatch.setenv("BIMS_MFA_ENCRYPTION_KEY", Fernet.generate_key().decode())


@pytest.fixture
def issuer():
    user = User.objects.create_user(
        username="synthetic-credential-issuer",
        password="Synthetic-HTTP-password-2026!",
    )
    state = AccountAuthorization.objects.create(account=user, role=Role.SYSTEM_ADMIN)
    secret = generate_secret()
    assert enroll_administrator(
        account_id=user.pk,
        secret=secret,
        code=pyotp.TOTP(secret).at(int(time.time()) - 30),
    )
    client = login_account(user)
    assert verify(client, secret).status_code == 200
    return client, state


@pytest.fixture
def target():
    user = User.objects.create_user(
        username="synthetic-credential-target",
        password="Synthetic-HTTP-password-2026!",
    )
    AccountAuthorization.objects.create(account=user, role=Role.BARANGAY_STAFF)
    return user


def issue(client, user):
    return post(client, f"/api/v1/administration/accounts/{user.pk}/temporary-password/", {})


def login_temporary(user, password):
    client = Client(enforce_csrf_checks=True)
    client.get("/api/v1/auth/csrf/")
    response = post(
        client, "/api/v1/auth/login/", {"username": user.username, "password": password}
    )
    return client, response


def payload(current, new=NEW):
    return {"current_password": current, "new_password": new, "confirmation": new}


def test_issuance_hash_uniqueness_disclosure_and_revision(issuer, target):
    client, _ = issuer
    original = target.authorization_state.revision
    first = issue(client, target)
    assert first.status_code == 200
    password = first.json()["temporary_password"]
    assert len(password) >= 40
    assert "no-store" in first["Cache-Control"]
    assert "Cookie" in first["Vary"]
    target.refresh_from_db()
    assert target.password != password and target.check_password(password)
    assert target.password_change_required and target.is_active
    assert target.temporary_password_expires_at - target.temporary_password_issued_at == timedelta(
        hours=24
    )
    assert target.authorization_state.revision == original + 1
    second = issue(client, target).json()["temporary_password"]
    assert second != password
    target.refresh_from_db()
    assert not target.check_password(password)
    assert password not in str(list(AuditEvent.objects.values()))
    assert second not in str(list(AuditEvent.objects.values()))
    directory = client.get("/api/v1/administration/accounts/")
    assert second not in directory.content.decode()


def test_custom_expiry(issuer, target, settings):
    settings.TEMPORARY_PASSWORD_SECONDS = 120
    issue(issuer[0], target)
    target.refresh_from_db()
    assert target.temporary_password_expires_at - target.temporary_password_issued_at == timedelta(
        seconds=120
    )


@pytest.mark.parametrize(
    "endpoint",
    [
        "/api/v1/readiness/",
        "/api/v1/residents/",
        "/api/v1/overview/",
        "/api/v1/administration/accounts/",
        "/api/v1/health/workspace/",
        "/api/v1/schema/",
        "/api/v1/housing-units/",
    ],
)
def test_direct_api_bypass_denied(issuer, target, endpoint):
    password = issue(issuer[0], target).json()["temporary_password"]
    client, response = login_temporary(target, password)
    assert response.status_code == 200
    assert client.get("/api/v1/session/").json()["password_change_required"] is True
    blocked = client.get(endpoint)
    assert blocked.status_code == 403
    assert blocked.json()["code"] == "password_change_required"
    assert "no-store" in blocked["Cache-Control"]


def test_expired_credential_rejected_at_login_and_in_existing_session(issuer, target):
    password = issue(issuer[0], target).json()["temporary_password"]
    client, _ = login_temporary(target, password)
    User.objects.filter(pk=target.pk).update(
        temporary_password_issued_at=timezone.now() - timedelta(days=2),
        temporary_password_expires_at=timezone.now() - timedelta(days=1),
    )
    assert login_temporary(target, password)[1].status_code == 401
    assert post(client, CHANGE, payload(password)).status_code == 403
    assert post(client, "/api/v1/auth/logout/", {}).status_code == 200


@pytest.mark.parametrize("new", ["1234567890123", "short", "password"])
def test_password_validators_reject(issuer, target, new):
    password = issue(issuer[0], target).json()["temporary_password"]
    client, _ = login_temporary(target, password)
    assert post(client, CHANGE, payload(password, new)).status_code == 400
    target.refresh_from_db()
    assert target.password_change_required and target.check_password(password)


def test_wrong_current_mismatch_reuse_csrf_and_unauthorized(issuer, target):
    password = issue(issuer[0], target).json()["temporary_password"]
    client, _ = login_temporary(target, password)
    assert post(client, CHANGE, payload("wrong")).status_code == 400
    assert (
        post(client, CHANGE, {**payload(password), "confirmation": "different"}).status_code == 400
    )
    assert post(client, CHANGE, payload(password, password)).status_code == 400
    assert post(client, CHANGE, payload(password), csrf=False).status_code == 403
    assert Client().post(CHANGE, payload(password)).status_code == 403


def test_success_invalidates_other_sessions_rotates_and_keeps_isolation(issuer, target):
    old = login_account(target)
    password = issue(issuer[0], target).json()["temporary_password"]
    assert old.get("/api/v1/session/").status_code in {401, 403}
    client, _ = login_temporary(target, password)
    other, _ = login_temporary(target, password)
    session_key = client.session.session_key
    response = post(client, CHANGE, payload(password))
    assert response.status_code == 200
    target.refresh_from_db()
    assert target.check_password(NEW) and not target.password_change_required
    assert target.temporary_password_issued_at is None
    assert target.temporary_password_expires_at is None
    assert target.password_changed_at is not None
    assert other.get("/api/v1/session/").status_code in {401, 403}
    assert client.get("/api/v1/residents/").status_code == 403
    assert client.session.session_key != session_key
    assert client.get("/api/v1/session/").json()["password_change_required"] is False


def test_issuance_requires_mfa_capability_and_nonself(issuer, target):
    unverified = login_account(issuer[1].account)
    assert issue(unverified, target).status_code == 403
    assert issue(login_account(target), target).status_code == 403
    anonymous = Client()
    anonymous.get("/api/v1/auth/csrf/")
    assert issue(anonymous, target).status_code == 403
    assert issue(issuer[0], issuer[1].account).status_code == 403
    assert (
        post(
            issuer[0],
            f"/api/v1/administration/accounts/{target.pk}/temporary-password/",
            {},
            csrf=False,
        ).status_code
        == 403
    )


def test_administrator_recovery_requires_existing_mfa(issuer):
    user = User.objects.create_user(username="synthetic-other-admin", password=NEW)
    AccountAuthorization.objects.create(account=user, role=Role.SYSTEM_ADMIN)
    assert issue(issuer[0], user).status_code == 403
    user.refresh_from_db()
    assert user.check_password(NEW)


def test_administrator_mfa_preserved_and_required(issuer, target):
    state = target.authorization_state
    state.role = Role.SYSTEM_ADMIN
    state.save()
    secret = generate_secret()
    assert enroll_administrator(
        account_id=target.pk,
        secret=secret,
        code=pyotp.TOTP(secret).at(int(time.time()) - 30),
    )
    before = AdministratorMFA.objects.get(authorization=state)
    password = issue(issuer[0], target).json()["temporary_password"]
    client, _ = login_temporary(target, password)
    assert post(client, CHANGE, payload(password)).status_code == 403
    assert verify(client, secret).status_code == 200
    assert post(client, CHANGE, payload(password)).status_code == 200
    status = client.get("/api/v1/administration/mfa/status/").json()
    assert not status["verified"] and status["challenge_valid"]
    after = AdministratorMFA.objects.get(authorization=state)
    assert bytes(before.encrypted_secret) == bytes(after.encrypted_secret)
    assert before.confirmed_at == after.confirmed_at
    assert after.last_accepted_step >= before.last_accepted_step


def test_activation_and_temporary_credentials_invalidate_each_other(issuer, target):
    actor = issuer[1].account
    token = issue_activation(actor=actor, account_id=target.pk)
    issue(issuer[0], target)
    with pytest.raises(ValidationError):
        complete_activation(account_id=target.pk, token=token, password=NEW)
    token = issue_activation(actor=actor, account_id=target.pk)
    target.refresh_from_db()
    assert not target.password_change_required and not target.has_usable_password()
    complete_activation(account_id=target.pk, token=token, password=NEW)


def test_existing_account_defaults_and_constraint(target):
    assert not target.password_change_required
    assert target.temporary_password_issued_at is None
    assert target.temporary_password_expires_at is None
    assert target.password_changed_at is None
    with pytest.raises(IntegrityError), transaction.atomic():
        User.objects.filter(pk=target.pk).update(temporary_password_issued_at=timezone.now())


def test_service_rechecks_stale_request_after_reset(issuer, target):
    password = issue(issuer[0], target).json()["temporary_password"]
    client, _ = login_temporary(target, password)
    request = RequestFactory().post(CHANGE)
    target.refresh_from_db()
    request.user = target
    request.session = client.session
    issue(issuer[0], target)
    with pytest.raises(PermissionDenied):
        change_password(request=request, current_password=password, new_password=NEW)


def test_change_rate_limit_and_failure_closed(issuer, target, monkeypatch):
    from common.rate_limits import LimiterUnavailable

    password = issue(issuer[0], target).json()["temporary_password"]
    client, _ = login_temporary(target, password)
    for _ in range(5):
        assert post(client, CHANGE, payload("wrong")).status_code == 400
    assert post(client, CHANGE, payload(password)).status_code == 429

    def unavailable(*args):
        raise LimiterUnavailable

    monkeypatch.setattr("accounts.credential_views.consume", unavailable)
    assert post(client, CHANGE, payload(password)).status_code == 503
    target.refresh_from_db()
    assert target.password_change_required and target.check_password(password)


def test_audit_failure_rolls_back_password_change(issuer, target, monkeypatch):
    password = issue(issuer[0], target).json()["temporary_password"]
    client, _ = login_temporary(target, password)

    def unavailable(**kwargs):
        raise RuntimeError("synthetic audit unavailable")

    monkeypatch.setattr("accounts.credentials.record_event", unavailable)
    with pytest.raises(RuntimeError, match="synthetic audit unavailable"):
        post(client, CHANGE, payload(password))
    target.refresh_from_db()
    assert target.password_change_required and target.check_password(password)
    assert client.get("/api/v1/session/").json()["password_change_required"]


def test_validator_change_hook_called_once(issuer, target, settings):
    password = issue(issuer[0], target).json()["temporary_password"]
    client, _ = login_temporary(target, password)
    settings.AUTH_PASSWORD_VALIDATORS = [
        {"NAME": "accounts.test_credentials.PasswordChangeRecorder"}
    ]
    PasswordChangeRecorder.changed.clear()
    assert post(client, CHANGE, payload(password)).status_code == 200
    assert PasswordChangeRecorder.changed == [NEW]
    PasswordChangeRecorder.changed.clear()


def test_additive_migration_preserves_existing_password_and_status():
    from django.db import connection
    from django.db.migrations.executor import MigrationExecutor

    executor = MigrationExecutor(connection)
    executor.migrate([("accounts", "0004_admin_mfa")])
    try:
        old_user = executor.loader.project_state([("accounts", "0004_admin_mfa")]).apps.get_model(
            "accounts", "User"
        )
        from django.contrib.auth.hashers import make_password

        hashed = make_password(NEW)
        active = old_user.objects.create(
            username="synthetic-existing-active", password=hashed, is_active=True
        )
        inactive = old_user.objects.create(
            username="synthetic-existing-inactive", password=hashed, is_active=False
        )
        old_state = executor.loader.project_state([("accounts", "0004_admin_mfa")]).apps.get_model(
            "accounts", "AccountAuthorization"
        )
        for user in (active, inactive):
            old_state.objects.create(account_id=user.pk, role=Role.BARANGAY_STAFF)
    finally:
        with connection.cursor() as cursor:
            # Validate pending deferred FK checks before test-only schema DDL.
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
    for pk, expected_active in [(active.pk, True), (inactive.pk, False)]:
        user = User.objects.get(pk=pk)
        assert user.password == hashed and user.is_active is expected_active
        assert not user.password_change_required
        assert user.temporary_password_issued_at is None
        assert user.temporary_password_expires_at is None
        assert user.password_changed_at is None
        assert user.authorization_state.initial_activation_pending is False
        state = user.authorization_state
        assert state.inactive_reason == (None if expected_active else "review_required")
        assert state.inactive_since is None
        assert state.revision == 1
        assert state.role == Role.BARANGAY_STAFF


def test_initial_provisioning_has_explicit_activation_eligibility(issuer):
    from accounts.admin_services import provision_account

    client, state = issuer
    user = provision_account(
        actor=state.account,
        username="synthetic-pending",
        display_name="Synthetic Pending",
        role=Role.BARANGAY_STAFF,
    )
    assert not user.is_active and user.authorization_state.initial_activation_pending
    response = issue(client, user)
    assert response.status_code == 200
    user.refresh_from_db()
    assert user.is_active and user.password_change_required
    assert not user.authorization_state.initial_activation_pending
    event = AuditEvent.objects.filter(action="accounts.temporary_password_issued").latest(
        "occurred_at"
    )
    assert event.metadata == {"purpose": "initial_activation"}


@pytest.mark.parametrize("via_token", [False, True])
def test_deactivation_blocks_both_recovery_paths_and_pending_token(issuer, target, via_token):
    from accounts.admin_services import deactivate_account

    client, state = issuer
    token = issue_activation(actor=state.account, account_id=target.pk)
    deactivate_account(actor=state.account, account_id=target.pk)
    target.refresh_from_db()
    assert not target.is_active and not target.authorization_state.initial_activation_pending
    if via_token:
        with pytest.raises(PermissionDenied):
            issue_activation(actor=state.account, account_id=target.pk)
    else:
        assert issue(client, target).status_code == 403
    with pytest.raises(ValidationError):
        complete_activation(account_id=target.pk, token=token, password=NEW)
    target.refresh_from_db()
    assert not target.is_active


def test_ambiguous_inactive_account_requires_review(issuer, target):
    target.is_active = False
    target.set_unusable_password()
    target.save()
    assert issue(issuer[0], target).status_code == 403
    with pytest.raises(PermissionDenied):
        issue_activation(actor=issuer[1].account, account_id=target.pk)


def test_pending_marker_cannot_be_supplied_by_api(issuer):
    response = post(
        issuer[0],
        "/api/v1/administration/accounts/",
        {
            "username": "synthetic-forged-pending",
            "display_name": "Synthetic",
            "role": Role.BARANGAY_STAFF,
            "initial_activation_pending": True,
        },
    )
    assert response.status_code == 400


@pytest.mark.parametrize(
    "requested_role",
    [
        Role.BARANGAY_ADMIN,
        Role.BARANGAY_STAFF,
        Role.HEALTH_WORKER,
    ],
)
@pytest.mark.parametrize("active", [True, False])
def test_http_system_administrator_demotion_denied(issuer, requested_role, active):
    from uuid import UUID

    client, _ = issuer

    user = User.objects.create_user(
        username="synthetic-protected-admin",
        password=NEW,
        is_active=active,
    )
    state = AccountAuthorization.objects.create(
        account=user,
        role=Role.SYSTEM_ADMIN,
    )

    original_revision = state.revision
    original_password = user.password

    events = AuditEvent.objects.filter(
        action="accounts.admin.role_change",
        target_type=user._meta.label_lower,
        target_id=UUID(int=user.pk),
    )
    original_count = events.count()

    response = post(
        client,
        f"/api/v1/administration/accounts/{user.pk}/role/",
        {"role": requested_role.value},
    )

    assert response.status_code == 403

    user.refresh_from_db()
    state.refresh_from_db()

    assert state.role == Role.SYSTEM_ADMIN
    assert state.revision == original_revision
    assert user.is_active == active
    assert user.password == original_password
    assert not state.initial_activation_pending
    assert events.count() == original_count


def test_http_operational_role_change_preserves_security(issuer, target):
    from uuid import UUID

    client, actor_state = issuer
    state = target.authorization_state
    original_revision = state.revision
    original_password = target.password

    response = post(
        client,
        f"/api/v1/administration/accounts/{target.pk}/role/",
        {"role": Role.HEALTH_WORKER.value},
    )

    assert response.status_code == 200

    target.refresh_from_db()
    state.refresh_from_db()

    assert state.role == Role.HEALTH_WORKER
    assert state.revision == original_revision + 1
    assert not target.is_active
    assert not state.initial_activation_pending
    assert target.password == original_password

    event = AuditEvent.objects.get(
        action="accounts.admin.role_change",
        target_type=target._meta.label_lower,
        target_id=UUID(int=target.pk),
    )

    assert event.actor_id == actor_state.account_id
    assert event.metadata == {
        "previous_role": Role.BARANGAY_STAFF.value,
        "role": Role.HEALTH_WORKER.value,
    }

    assert issue(client, target).status_code == 403


@pytest.mark.parametrize(
    "reason",
    ["deactivated", "role_changed", "review_required"],
)
def test_http_recovery_denies_inconsistent_active_account(issuer, target, reason):
    from django.utils import timezone

    client, _ = issuer
    state = target.authorization_state

    state.inactive_reason = reason
    state.inactive_since = None if reason == "review_required" else timezone.now()
    state.save(update_fields=["inactive_reason", "inactive_since"])

    original_password = target.password
    original_revision = state.revision
    original_timestamp = state.inactive_since

    original_audit_count = AuditEvent.objects.filter(
        action="accounts.temporary_password_issued"
    ).count()

    assert target.is_active

    response = issue(client, target)

    assert response.status_code == 403
    assert "temporary_password" not in response.json()

    target.refresh_from_db()
    state.refresh_from_db()

    assert target.is_active
    assert target.password == original_password
    assert not target.password_change_required
    assert target.temporary_password_issued_at is None
    assert target.temporary_password_expires_at is None

    assert state.revision == original_revision
    assert state.inactive_reason == reason
    assert state.inactive_since == original_timestamp
    assert not state.initial_activation_pending

    assert (
        AuditEvent.objects.filter(action="accounts.temporary_password_issued").count()
        == original_audit_count
    )


@pytest.mark.parametrize(
    "reason,pending",
    [
        ("deactivated", False),
        ("role_changed", False),
        ("review_required", False),
        (None, True),
    ],
)
@pytest.mark.parametrize(
    "operation",
    ["new_login", "existing_session"],
)
def test_http_authentication_denies_inconsistent_lifecycle(target, reason, pending, operation):
    client = login_account(target)

    assert client.get("/api/v1/session/").status_code == 200

    state = target.authorization_state
    original_revision = state.revision
    original_password = target.password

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

    if operation == "new_login":
        rejected_client, response = login_temporary(
            target,
            "Synthetic-HTTP-password-2026!",
        )

        assert response.status_code == 401
        assert "_auth_user_id" not in rejected_client.session
    else:
        response = client.get("/api/v1/session/")

        assert response.status_code == 401
        assert "no-store" in response["Cache-Control"]
        assert "_auth_user_id" not in client.session
        assert client.get("/api/v1/session/").status_code == 403

    target.refresh_from_db()
    state.refresh_from_db()

    assert target.password == original_password
    assert target.is_active
    assert state.revision == original_revision
    assert state.inactive_reason == reason
    assert state.initial_activation_pending is pending


@pytest.mark.parametrize(
    "reason,pending",
    [
        ("deactivated", False),
        ("role_changed", False),
        ("review_required", False),
        (None, True),
    ],
)
@pytest.mark.parametrize(
    "operation",
    ["enrollment", "verification"],
)
def test_mfa_service_denies_inconsistent_lifecycle(monkeypatch, reason, pending, operation):
    from accounts.mfa import verify_administrator_code

    fixed_time = 1800000000

    monkeypatch.setattr(
        "accounts.mfa.time",
        lambda: fixed_time,
    )

    user = User.objects.create_user(
        username="synthetic-mfa-lifecycle-admin",
        password="Synthetic-HTTP-password-2026!",
    )

    state = AccountAuthorization.objects.create(
        account=user,
        role=Role.SYSTEM_ADMIN,
    )

    secret = generate_secret()
    totp = pyotp.TOTP(secret)

    if operation == "verification":
        assert enroll_administrator(
            account_id=user.pk,
            secret=secret,
            code=totp.at(fixed_time - 30),
        )

    state.refresh_from_db()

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

    original_revision = state.revision

    original_audit_count = AuditEvent.objects.filter(
        action__in=[
            "accounts.admin.mfa_enrolled",
            "accounts.admin.mfa_verified",
        ]
    ).count()

    if operation == "enrollment":
        assert not enroll_administrator(
            account_id=user.pk,
            secret=secret,
            code=totp.at(fixed_time),
        )

        assert not AdministratorMFA.objects.filter(authorization=state).exists()
    else:
        credential = AdministratorMFA.objects.get(authorization=state)

        original_step = credential.last_accepted_step

        assert not verify_administrator_code(
            account_id=user.pk,
            revision=state.revision,
            code=totp.at(fixed_time),
        )

        credential.refresh_from_db()

        assert credential.last_accepted_step == original_step

    state.refresh_from_db()

    assert state.revision == original_revision

    assert (
        AuditEvent.objects.filter(
            action__in=[
                "accounts.admin.mfa_enrolled",
                "accounts.admin.mfa_verified",
            ]
        ).count()
        == original_audit_count
    )


@pytest.mark.parametrize(
    "reason,pending",
    [
        ("deactivated", False),
        ("role_changed", False),
        ("review_required", False),
        (None, True),
    ],
)
def test_direct_password_change_denies_inconsistent_lifecycle(issuer, target, reason, pending):
    password = issue(issuer[0], target).json()["temporary_password"]
    client, response = login_temporary(target, password)
    assert response.status_code == 200

    target.refresh_from_db()

    request = RequestFactory().post(CHANGE)
    request.user = target
    request.session = client.session

    state = target.authorization_state
    state.refresh_from_db()

    original_password = target.password
    original_revision = state.revision
    original_issued = target.temporary_password_issued_at
    original_expiry = target.temporary_password_expires_at
    original_changed = target.password_changed_at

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

    original_audit_count = AuditEvent.objects.count()

    with pytest.raises(PermissionDenied):
        change_password(
            request=request,
            current_password=password,
            new_password=NEW,
        )

    target.refresh_from_db()
    state.refresh_from_db()

    assert target.password == original_password
    assert target.password_change_required
    assert target.is_active
    assert target.temporary_password_issued_at == original_issued
    assert target.temporary_password_expires_at == original_expiry
    assert target.password_changed_at == original_changed
    assert state.revision == original_revision
    assert state.inactive_reason == reason
    assert state.initial_activation_pending is pending
    assert AuditEvent.objects.count() == original_audit_count


def test_legacy_login_remains_compatible():
    from accounts.session_security import SESSION_REVISION_KEY

    user = User.objects.create_user(
        username="synthetic-legacy-compatibility",
        password="Synthetic-HTTP-password-2026!",
    )

    assert not AccountAuthorization.objects.filter(account=user).exists()

    client = login_account(user)

    response = client.get("/api/v1/session/")

    assert response.status_code == 200
    assert response.json()["role"] is None
    assert response.json()["authorization_revision"] is None
    assert SESSION_REVISION_KEY not in client.session

    assert not AccountAuthorization.objects.filter(account=user).exists()


def test_http_recovery_denies_active_pending_account(issuer, target):
    state = target.authorization_state
    state.initial_activation_pending = True
    state.save(update_fields=["initial_activation_pending"])

    original_password = target.password
    original_revision = state.revision

    response = issue(issuer[0], target)

    assert response.status_code == 403
    assert "temporary_password" not in response.json()

    target.refresh_from_db()
    state.refresh_from_db()

    assert target.is_active
    assert target.password == original_password
    assert not target.password_change_required
    assert state.revision == original_revision
    assert state.initial_activation_pending
