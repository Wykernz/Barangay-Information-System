"""Dedicated administrator identity onboarding security acceptance."""

from datetime import timedelta
from uuid import UUID

import pyotp
import pytest
from django.test import Client
from django.utils import timezone

from accounts.administrator_identities import (
    administrator_credential_eligible,
    administrator_enrollment_eligible,
    administrator_onboarding_status,
)
from accounts.mfa import (
    decrypt_secret,
    enroll_administrator,
    generate_secret,
)
from accounts.models import AccountAuthorization, AdministratorMFA, User
from accounts.test_account_reactivation import (
    FIXED_TIME,
    environment,
    issuer,
    post,
)
from audit.models import AuditEvent

__all__ = ["environment", "issuer"]

pytestmark = pytest.mark.django_db

IDENTITY_URL = "/api/v1/administration/accounts/administrator-identity/"


@pytest.fixture(autouse=True)
def onboarding_enabled(settings):
    settings.BIMS_ADMINISTRATION_ENABLED = True
    settings.ROOT_URLCONF = "accounts.test_admin_http"


def identity_payload(**overrides):
    data = {
        "username": "onboarding-test-admin",
        "display_name": "Onboarding Test Administrator",
        "reason": "Approved additional administrator appointment.",
        "code": "123456",
    }
    data.update(overrides)
    return data


def snapshot():
    return (
        User.objects.count(),
        AccountAuthorization.objects.count(),
        AdministratorMFA.objects.count(),
    )


def test_anonymous_identity_creation_denied():
    before = snapshot()

    response = Client().post(
        IDENTITY_URL,
        identity_payload(),
        content_type="application/json",
    )

    assert response.status_code in (401, 403)
    assert snapshot() == before


@pytest.mark.parametrize(
    "role",
    ["barangay_admin", "barangay_staff", "health_worker", "system_admin"],
)
def test_unverified_identity_creation_denied(role):
    user = User.objects.create_user(
        username=f"onboarding-issuer-{role}",
        password="Synthetic-Test-Password-Only-123!",
    )
    state = AccountAuthorization.objects.create(
        account=user,
        role=role,
    )

    client = Client()
    client.force_login(user)

    session = client.session
    session["bims_authorization_revision"] = state.revision
    session.save()

    before = snapshot()

    response = client.post(
        IDENTITY_URL,
        identity_payload(),
        content_type="application/json",
    )

    assert response.status_code in (401, 403)
    assert snapshot() == before


def test_legacy_superuser_identity_creation_denied():
    user = User.objects.create_superuser(
        username="onboarding-legacy-superuser",
        password="Synthetic-Test-Password-Only-123!",
    )

    client = Client()
    client.force_login(user)

    before = snapshot()

    response = client.post(
        IDENTITY_URL,
        identity_payload(),
        content_type="application/json",
    )

    assert response.status_code in (401, 403)
    assert snapshot() == before


CREATED_ACTION = "accounts.admin.administrator_identity_created"
DENIED_ACTION = "accounts.admin.administrator_identity_denied"


def verified_payload(issuer, **overrides):
    _, _, totp, clock = issuer
    data = identity_payload(code=totp.at(clock[0]))
    data.update(overrides)
    return data


def issuer_step(issuer):
    return AdministratorMFA.objects.get(authorization=issuer[1]).last_accepted_step


def test_verified_administrator_creates_inactive_identity(issuer):
    before = snapshot()
    previous_step = issuer_step(issuer)
    data = verified_payload(issuer)

    response = post(issuer[0], IDENTITY_URL, data)

    assert response.status_code == 201

    user = User.objects.get(username=data["username"])
    state = AccountAuthorization.objects.get(account=user)

    assert not user.is_active
    assert not user.has_usable_password()
    assert not user.is_staff
    assert not user.is_superuser
    assert not user.password_change_required
    assert user.password_changed_at is None
    assert user.temporary_password_issued_at is None
    assert user.temporary_password_expires_at is None
    assert not user.groups.exists()
    assert not user.user_permissions.exists()

    assert state.role == "system_admin"
    assert state.provisioning_origin == "administrator_identity"
    assert state.revision == 1
    assert state.initial_activation_pending
    assert not state.capability_grants.exists()
    assert not AdministratorMFA.objects.filter(authorization=state).exists()

    assert snapshot() == (before[0] + 1, before[1] + 1, before[2])
    assert issuer_step(issuer) > previous_step

    body = response.json()
    assert body["administrator_onboarding_status"] == "mfa_enrollment_pending"
    assert body["administrator_credential_eligible"] is False
    assert body["temporary_password_eligible"] is False
    assert "temporary_password" not in body
    assert "password" not in body
    assert "no-store" in response.headers["Cache-Control"]

    event = AuditEvent.objects.get(action=CREATED_ACTION)
    assert event.actor_id == issuer[1].account_id
    assert event.target_id == UUID(int=user.pk)
    assert event.metadata == {
        "reason": data["reason"],
        "revision": 1,
        "state": "mfa_enrollment_pending",
    }

    assert not AuditEvent.objects.filter(action=DENIED_ACTION).exists()


@pytest.mark.parametrize(
    "overrides",
    [
        {"username": ""},
        {"username": None},
        {"username": 123},
        {"display_name": ""},
        {"display_name": None},
        {"reason": "short"},
        {"reason": "x" * 501},
        {"reason": True},
        {"reason": "Invalid" + chr(10) + "provisioning reason"},
        {"code": 123456},
        {"code": "12345"},
        {"code": "１２３４５６"},
        {"role": "system_admin"},
        {"is_superuser": True},
        {"is_staff": True},
        {"is_active": True},
        {"password": "Synthetic-Unapproved-Password!"},
        {"initial_activation_pending": False},
    ],
)
def test_invalid_creation_payload(issuer, overrides):
    before = snapshot()
    previous_step = issuer_step(issuer)

    response = post(
        issuer[0],
        IDENTITY_URL,
        verified_payload(issuer, **overrides),
    )

    assert response.status_code == 400
    assert snapshot() == before
    assert issuer_step(issuer) == previous_step
    assert not AuditEvent.objects.filter(action__in=[CREATED_ACTION, DENIED_ACTION]).exists()


@pytest.mark.parametrize(
    "field",
    ["username", "display_name", "reason", "code"],
)
def test_required_creation_fields(issuer, field):
    data = verified_payload(issuer)
    del data[field]

    before = snapshot()
    previous_step = issuer_step(issuer)

    response = post(issuer[0], IDENTITY_URL, data)

    assert response.status_code == 400
    assert snapshot() == before
    assert issuer_step(issuer) == previous_step


@pytest.mark.parametrize(
    "username",
    ["existing-onboarding-account", "EXISTING-ONBOARDING-ACCOUNT"],
)
def test_duplicate_identity_denied(issuer, username):
    User.objects.create_user(username="existing-onboarding-account")

    before = snapshot()
    previous_step = issuer_step(issuer)

    response = post(
        issuer[0],
        IDENTITY_URL,
        verified_payload(issuer, username=username),
    )

    assert response.status_code == 400
    assert snapshot() == before
    assert issuer_step(issuer) == previous_step
    assert not AuditEvent.objects.filter(action=CREATED_ACTION).exists()


@pytest.mark.parametrize("kind", ["invalid", "replayed"])
def test_creation_mfa_denial_is_sanitized(issuer, kind):
    _, state, totp, clock = issuer

    if kind == "replayed":
        code = totp.at(FIXED_TIME)
    else:
        accepted = {totp.at(clock[0] + delta) for delta in (-30, 0, 30)}
        code = next(f"{value:06d}" for value in range(4) if f"{value:06d}" not in accepted)

    before = snapshot()
    previous_step = issuer_step(issuer)

    response = post(
        issuer[0],
        IDENTITY_URL,
        verified_payload(issuer, code=code),
    )

    assert response.status_code == 403
    assert snapshot() == before
    assert issuer_step(issuer) == previous_step

    event = AuditEvent.objects.get(action=DENIED_ACTION)
    assert event.actor_id == state.account_id
    assert event.target_id == UUID(int=state.account_id)
    assert event.metadata == {
        "category": "mfa_rejected",
        "target_attribution": "issuer",
    }
    assert not AuditEvent.objects.filter(action=CREATED_ACTION).exists()


def test_creation_code_cannot_be_reused(issuer):
    data = verified_payload(issuer)

    first = post(issuer[0], IDENTITY_URL, data)
    assert first.status_code == 201

    before = snapshot()
    previous_step = issuer_step(issuer)

    data["username"] = "second-onboarding-test-admin"
    second = post(issuer[0], IDENTITY_URL, data)

    assert second.status_code == 403
    assert snapshot() == before
    assert issuer_step(issuer) == previous_step
    assert AuditEvent.objects.filter(action=CREATED_ACTION).count() == 1
    assert AuditEvent.objects.filter(action=DENIED_ACTION).count() == 1


def test_creation_requires_csrf(issuer):
    before = snapshot()
    previous_step = issuer_step(issuer)

    response = issuer[0].post(
        IDENTITY_URL,
        verified_payload(issuer),
        content_type="application/json",
    )

    assert response.status_code == 403
    assert snapshot() == before
    assert issuer_step(issuer) == previous_step
    assert not AuditEvent.objects.filter(action__in=[CREATED_ACTION, DENIED_ACTION]).exists()


@pytest.fixture
def pending_administrator(issuer):
    data = verified_payload(issuer)

    response = post(issuer[0], IDENTITY_URL, data)
    assert response.status_code == 201

    user = User.objects.get(username=data["username"])
    state = AccountAuthorization.objects.get(account=user)

    issuer[3][0] += 30

    return user, state


def enroll_pending(issuer, pending_administrator):
    user, state = pending_administrator

    secret = generate_secret()
    totp = pyotp.TOTP(secret)

    assert enroll_administrator(
        account_id=user.pk,
        expected_revision=state.revision,
        secret=secret,
        code=totp.at(issuer[3][0]),
    )

    user.refresh_from_db()
    state.refresh_from_db()

    return secret


def test_pending_identity_can_enroll_without_password(issuer, pending_administrator):
    user, state = pending_administrator
    previous_revision = state.revision

    assert administrator_enrollment_eligible(user, state)
    assert not administrator_credential_eligible(user, state)

    secret = enroll_pending(issuer, pending_administrator)

    credential = AdministratorMFA.objects.get(authorization=state)

    assert credential.confirmed_at is not None
    assert credential.last_accepted_step is not None
    assert decrypt_secret(state.pk, credential.encrypted_secret) == secret

    assert state.revision == previous_revision + 1
    assert state.initial_activation_pending
    assert state.role == "system_admin"

    assert not user.is_active
    assert not user.has_usable_password()
    assert not user.password_change_required
    assert user.password_changed_at is None

    assert not administrator_enrollment_eligible(user, state)
    assert administrator_credential_eligible(user, state)
    assert administrator_onboarding_status(user, state) == "credentials_pending"


@pytest.mark.parametrize(
    "condition",
    ["missing_revision", "stale_revision", "invalid_code"],
)
def test_pending_enrollment_denial_preserves_identity(issuer, pending_administrator, condition):
    user, state = pending_administrator
    previous_revision = state.revision

    secret = generate_secret()
    totp = pyotp.TOTP(secret)
    now = issuer[3][0]

    revision = state.revision
    code = totp.at(now)

    if condition == "missing_revision":
        revision = None
    elif condition == "stale_revision":
        revision += 1
    else:
        accepted = {totp.at(now + delta) for delta in (-30, 0, 30)}
        code = next(f"{value:06d}" for value in range(4) if f"{value:06d}" not in accepted)

    assert not enroll_administrator(
        account_id=user.pk,
        expected_revision=revision,
        secret=secret,
        code=code,
    )

    user.refresh_from_db()
    state.refresh_from_db()

    assert state.revision == previous_revision
    assert state.initial_activation_pending
    assert not user.is_active
    assert not user.has_usable_password()
    assert not AdministratorMFA.objects.filter(authorization=state).exists()

    assert administrator_onboarding_status(user, state) == "mfa_enrollment_pending"


def test_pending_enrollment_cannot_replace_authenticator(issuer, pending_administrator):
    user, state = pending_administrator

    enroll_pending(issuer, pending_administrator)

    before = AdministratorMFA.objects.filter(authorization=state).values().get()

    previous_revision = state.revision

    replacement = generate_secret()

    assert not enroll_administrator(
        account_id=user.pk,
        expected_revision=state.revision,
        secret=replacement,
        code=pyotp.TOTP(replacement).at(issuer[3][0]),
    )

    state.refresh_from_db()

    assert state.revision == previous_revision
    assert AdministratorMFA.objects.filter(authorization=state).values().get() == before


@pytest.mark.parametrize("enrolled", [False, True])
def test_ordinary_password_issuance_cannot_bypass_onboarding(
    issuer, pending_administrator, enrolled
):
    user, state = pending_administrator

    if enrolled:
        enroll_pending(issuer, pending_administrator)

    previous_revision = state.revision

    response = post(
        issuer[0],
        f"/api/v1/administration/accounts/{user.pk}/temporary-password/",
        {},
    )

    assert response.status_code == 403

    user.refresh_from_db()
    state.refresh_from_db()

    assert not user.is_active
    assert not user.has_usable_password()
    assert state.initial_activation_pending
    assert state.revision == previous_revision
    assert "temporary_password" not in response.json()


def test_dedicated_issuance_requires_prior_enrollment(issuer, pending_administrator):
    user, state = pending_administrator
    previous_revision = state.revision
    previous_step = issuer_step(issuer)

    response = post(
        issuer[0],
        f"/api/v1/administration/accounts/{user.pk}/administrator-credentials/",
        {
            "reason": "Reviewed initial administrator credential issuance.",
            "code": issuer[2].at(issuer[3][0]),
            "expected_revision": str(state.revision),
        },
    )

    assert response.status_code == 403

    user.refresh_from_db()
    state.refresh_from_db()

    assert not user.is_active
    assert not user.has_usable_password()
    assert state.initial_activation_pending
    assert state.revision == previous_revision
    assert issuer_step(issuer) == previous_step

    event = AuditEvent.objects.get(action="accounts.admin.administrator_credentials_denied")

    assert event.metadata == {
        "category": "target_ineligible",
        "target_attribution": "target",
    }
    assert event.target_id == UUID(int=user.pk)
    assert "temporary_password" not in response.json()


ISSUED_ACTION = "accounts.admin.administrator_credentials_issued"
ISSUANCE_DENIED_ACTION = "accounts.admin.administrator_credentials_denied"


@pytest.fixture
def enrolled_administrator(issuer, pending_administrator):
    enroll_pending(issuer, pending_administrator)
    return pending_administrator


def credential_endpoint(account_id):
    return f"/api/v1/administration/accounts/{account_id}/administrator-credentials/"


def issuance_payload(issuer, state, **overrides):
    data = {
        "reason": "Reviewed initial administrator credential issuance.",
        "code": issuer[2].at(issuer[3][0]),
        "expected_revision": str(state.revision),
    }
    data.update(overrides)
    return data


def account_snapshot(user, state):
    user.refresh_from_db()
    state.refresh_from_db()

    return (
        user.password,
        user.is_active,
        user.password_change_required,
        user.password_changed_at,
        user.temporary_password_issued_at,
        user.temporary_password_expires_at,
        state.revision,
        state.initial_activation_pending,
        state.role,
        state.provisioning_origin,
        list(AdministratorMFA.objects.filter(authorization=state).values()),
    )


def test_secure_initial_administrator_issuance(issuer, enrolled_administrator):
    user, state = enrolled_administrator
    previous_revision = state.revision
    previous_step = issuer_step(issuer)

    mfa_before = AdministratorMFA.objects.filter(authorization=state).values().get()

    response = post(
        issuer[0],
        credential_endpoint(user.pk),
        issuance_payload(issuer, state),
    )

    assert response.status_code == 200

    body = response.json()
    password = body["temporary_password"]

    assert isinstance(password, str)
    assert password
    assert body["account_id"] == user.pk
    assert body["expires_in_seconds"] > 0
    assert "no-store" in response.headers["Cache-Control"]

    user.refresh_from_db()
    state.refresh_from_db()

    assert user.is_active
    assert user.has_usable_password()
    assert user.password != password
    assert user.check_password(password)
    assert user.password_change_required
    assert user.password_changed_at is None

    assert user.temporary_password_issued_at is not None
    assert user.temporary_password_expires_at > timezone.now()

    assert state.revision == previous_revision + 1
    assert not state.initial_activation_pending
    assert state.role == "system_admin"
    assert state.provisioning_origin == "administrator_identity"

    assert not user.is_staff
    assert not user.is_superuser
    assert not user.groups.exists()
    assert not user.user_permissions.exists()
    assert not state.capability_grants.exists()

    assert AdministratorMFA.objects.filter(authorization=state).values().get() == mfa_before

    assert issuer_step(issuer) > previous_step

    assert administrator_onboarding_status(user, state) == "password_change_required"

    assert not administrator_credential_eligible(user, state)

    event = AuditEvent.objects.get(action=ISSUED_ACTION)

    assert event.actor_id == issuer[1].account_id
    assert event.target_id == UUID(int=user.pk)
    assert event.metadata["previous_revision"] == previous_revision
    assert event.metadata["revision"] == state.revision
    assert password not in str(event.metadata)

    assert not AuditEvent.objects.filter(action=ISSUANCE_DENIED_ACTION).exists()


@pytest.mark.parametrize(
    "revision",
    [None, True, 1, "", "01", "0", "-1", "9223372036854775808"],
)
def test_issuance_rejects_invalid_revision_representation(issuer, enrolled_administrator, revision):
    user, state = enrolled_administrator

    before = account_snapshot(user, state)
    previous_step = issuer_step(issuer)

    response = post(
        issuer[0],
        credential_endpoint(user.pk),
        issuance_payload(issuer, state, expected_revision=revision),
    )

    assert response.status_code == 400
    assert account_snapshot(user, state) == before
    assert issuer_step(issuer) == previous_step

    assert not AuditEvent.objects.filter(
        action__in=[ISSUED_ACTION, ISSUANCE_DENIED_ACTION]
    ).exists()


@pytest.mark.parametrize(
    "field",
    ["reason", "code", "expected_revision"],
)
def test_issuance_requires_all_fields(issuer, enrolled_administrator, field):
    user, state = enrolled_administrator
    before = account_snapshot(user, state)
    previous_step = issuer_step(issuer)

    data = issuance_payload(issuer, state)
    del data[field]

    response = post(issuer[0], credential_endpoint(user.pk), data)

    assert response.status_code == 400
    assert account_snapshot(user, state) == before
    assert issuer_step(issuer) == previous_step


def test_issuance_rejects_unexpected_fields(issuer, enrolled_administrator):
    user, state = enrolled_administrator
    before = account_snapshot(user, state)
    previous_step = issuer_step(issuer)

    response = post(
        issuer[0],
        credential_endpoint(user.pk),
        issuance_payload(issuer, state, is_superuser=True),
    )

    assert response.status_code == 400
    assert account_snapshot(user, state) == before
    assert issuer_step(issuer) == previous_step


def test_issuance_rejects_stale_revision(issuer, enrolled_administrator):
    user, state = enrolled_administrator
    before = account_snapshot(user, state)
    previous_step = issuer_step(issuer)

    response = post(
        issuer[0],
        credential_endpoint(user.pk),
        issuance_payload(
            issuer,
            state,
            expected_revision=str(state.revision - 1),
        ),
    )

    assert response.status_code == 409
    assert account_snapshot(user, state) == before
    assert issuer_step(issuer) == previous_step

    event = AuditEvent.objects.get(action=ISSUANCE_DENIED_ACTION)

    assert event.metadata == {
        "category": "stale_revision",
        "target_attribution": "target",
    }
    assert event.target_id == UUID(int=user.pk)


@pytest.mark.parametrize("kind", ["invalid", "replayed"])
def test_issuance_requires_fresh_issuer_mfa(issuer, enrolled_administrator, kind):
    user, state = enrolled_administrator
    before = account_snapshot(user, state)
    previous_step = issuer_step(issuer)

    if kind == "replayed":
        code = issuer[2].at(issuer[3][0] - 30)
    else:
        accepted = {issuer[2].at(issuer[3][0] + delta) for delta in (-30, 0, 30)}
        code = next(f"{value:06d}" for value in range(4) if f"{value:06d}" not in accepted)

    response = post(
        issuer[0],
        credential_endpoint(user.pk),
        issuance_payload(issuer, state, code=code),
    )

    assert response.status_code == 403
    assert account_snapshot(user, state) == before
    assert issuer_step(issuer) == previous_step

    event = AuditEvent.objects.get(action=ISSUANCE_DENIED_ACTION)

    assert event.metadata == {
        "category": "mfa_rejected",
        "target_attribution": "target",
    }
    assert event.target_id == UUID(int=user.pk)


def test_administrator_cannot_issue_own_credentials(issuer):
    state = issuer[1]
    user = state.account

    before = account_snapshot(user, state)
    previous_step = issuer_step(issuer)

    response = post(
        issuer[0],
        credential_endpoint(user.pk),
        issuance_payload(issuer, state),
    )

    assert response.status_code == 403
    assert account_snapshot(user, state) == before
    assert issuer_step(issuer) == previous_step

    event = AuditEvent.objects.get(action=ISSUANCE_DENIED_ACTION)

    assert event.metadata == {
        "category": "target_unavailable",
        "target_attribution": "issuer",
    }
    assert event.target_id == UUID(int=user.pk)


def test_unexpired_initial_password_cannot_be_reissued(issuer, enrolled_administrator):
    user, state = enrolled_administrator

    response = post(
        issuer[0],
        credential_endpoint(user.pk),
        issuance_payload(issuer, state),
    )
    assert response.status_code == 200

    issuer[3][0] += 30

    before = account_snapshot(user, state)
    previous_step = issuer_step(issuer)

    response = post(
        issuer[0],
        credential_endpoint(user.pk),
        issuance_payload(issuer, state),
    )

    assert response.status_code == 403
    assert account_snapshot(user, state) == before
    assert issuer_step(issuer) == previous_step

    assert AuditEvent.objects.filter(action=ISSUED_ACTION).count() == 1


def test_expired_initial_password_can_be_reissued(issuer, enrolled_administrator):
    user, state = enrolled_administrator

    first = post(
        issuer[0],
        credential_endpoint(user.pk),
        issuance_payload(issuer, state),
    )
    assert first.status_code == 200

    old_password = first.json()["temporary_password"]

    user.refresh_from_db()
    state.refresh_from_db()

    now = timezone.now()

    user.temporary_password_issued_at = now - timedelta(hours=25)
    user.temporary_password_expires_at = now - timedelta(hours=1)

    user.save(
        update_fields=[
            "temporary_password_issued_at",
            "temporary_password_expires_at",
        ]
    )

    assert administrator_credential_eligible(user, state)
    assert administrator_onboarding_status(user, state) == "temporary_expired"

    previous_revision = state.revision

    mfa_before = AdministratorMFA.objects.filter(authorization=state).values().get()

    issuer[3][0] += 30

    second = post(
        issuer[0],
        credential_endpoint(user.pk),
        issuance_payload(issuer, state),
    )

    assert second.status_code == 200

    new_password = second.json()["temporary_password"]

    user.refresh_from_db()
    state.refresh_from_db()

    assert new_password != old_password
    assert not user.check_password(old_password)
    assert user.check_password(new_password)
    assert user.password_change_required
    assert user.password_changed_at is None
    assert state.revision == previous_revision + 1
    assert user.temporary_password_expires_at > timezone.now()

    assert AdministratorMFA.objects.filter(authorization=state).values().get() == mfa_before

    assert AuditEvent.objects.filter(action=ISSUED_ACTION).count() == 2


@pytest.mark.parametrize("insert_first", [False, True])
def test_identity_success_audit_failure_rolls_back(issuer, monkeypatch, insert_first):
    from accounts import administrator_identities

    original = administrator_identities.record_event

    before = snapshot()
    previous_step = issuer_step(issuer)
    audit_before = AuditEvent.objects.count()

    def fail_audit(*args, **kwargs):
        if kwargs.get("action") == CREATED_ACTION:
            if insert_first:
                original(*args, **kwargs)
            raise RuntimeError("Synthetic audit failure.")
        return original(*args, **kwargs)

    monkeypatch.setattr(
        administrator_identities,
        "record_event",
        fail_audit,
    )

    client = issuer[0]
    client.raise_request_exception = False

    response = post(
        client,
        IDENTITY_URL,
        verified_payload(issuer),
    )

    assert response.status_code == 500
    assert snapshot() == before
    assert issuer_step(issuer) == previous_step
    assert AuditEvent.objects.count() == audit_before

    assert not User.objects.filter(username="onboarding-test-admin").exists()

    assert not AuditEvent.objects.filter(action=CREATED_ACTION).exists()


@pytest.mark.parametrize("insert_first", [False, True])
@pytest.mark.parametrize(
    "failed_action",
    [
        "accounts.temporary_password_issued",
        ISSUED_ACTION,
    ],
)
def test_credential_success_audit_failure_rolls_back(
    issuer,
    enrolled_administrator,
    monkeypatch,
    insert_first,
    failed_action,
):
    from accounts import credentials

    user, state = enrolled_administrator

    before = account_snapshot(user, state)
    previous_step = issuer_step(issuer)
    audit_before = AuditEvent.objects.count()

    original = credentials.record_event

    def fail_audit(*args, **kwargs):
        if kwargs.get("action") == failed_action:
            if insert_first:
                original(*args, **kwargs)
            raise RuntimeError("Synthetic audit failure.")
        return original(*args, **kwargs)

    monkeypatch.setattr(
        credentials,
        "record_event",
        fail_audit,
    )

    client = issuer[0]
    client.raise_request_exception = False

    response = post(
        client,
        credential_endpoint(user.pk),
        issuance_payload(issuer, state),
    )

    assert response.status_code == 500
    assert account_snapshot(user, state) == before
    assert issuer_step(issuer) == previous_step
    assert AuditEvent.objects.count() == audit_before

    assert not user.is_active
    assert not user.has_usable_password()
    assert state.initial_activation_pending
    assert administrator_credential_eligible(user, state)


@pytest.mark.parametrize("operation", ["identity", "credentials"])
@pytest.mark.parametrize("insert_first", [False, True])
def test_denial_audit_failure_is_private_and_atomic(
    issuer,
    enrolled_administrator,
    monkeypatch,
    operation,
    insert_first,
):
    from accounts import administrator_onboarding_audit

    user, state = enrolled_administrator

    before = account_snapshot(user, state)
    counts_before = snapshot()
    previous_step = issuer_step(issuer)
    audit_before = AuditEvent.objects.count()

    original = administrator_onboarding_audit.record_event

    def fail_audit(*args, **kwargs):
        if insert_first:
            original(*args, **kwargs)
        raise RuntimeError("Synthetic private audit failure.")

    monkeypatch.setattr(
        administrator_onboarding_audit,
        "record_event",
        fail_audit,
    )

    if operation == "identity":
        accepted = {issuer[2].at(issuer[3][0] + delta) for delta in (-30, 0, 30)}

        code = next(f"{value:06d}" for value in range(4) if f"{value:06d}" not in accepted)

        response = post(
            issuer[0],
            IDENTITY_URL,
            verified_payload(
                issuer,
                username="denial-audit-test-admin",
                code=code,
            ),
        )
    else:
        response = post(
            issuer[0],
            credential_endpoint(user.pk),
            issuance_payload(
                issuer,
                state,
                expected_revision=str(state.revision - 1),
            ),
        )

    assert response.status_code == 503
    assert response.json() == {"detail": "Security auditing unavailable."}

    assert "no-store" in response.headers["Cache-Control"]

    assert account_snapshot(user, state) == before
    assert snapshot() == counts_before
    assert issuer_step(issuer) == previous_step
    assert AuditEvent.objects.count() == audit_before


@pytest.mark.parametrize(
    "kind",
    ["missing", "unmanaged", "staff_flag", "superuser"],
)
def test_unavailable_credential_targets_are_sanitized(issuer, enrolled_administrator, kind):
    user, state = enrolled_administrator
    account_id = user.pk

    if kind == "missing":
        account_id = User.objects.order_by("-pk").first().pk + 1000
    elif kind == "unmanaged":
        account_id = User.objects.create_user(username="synthetic-unmanaged-onboarding").pk
    elif kind == "staff_flag":
        User.objects.filter(pk=user.pk).update(is_staff=True)
    else:
        User.objects.filter(pk=user.pk).update(is_superuser=True)

    before = account_snapshot(user, state)
    counts_before = snapshot()
    previous_step = issuer_step(issuer)

    response = post(
        issuer[0],
        credential_endpoint(account_id),
        issuance_payload(issuer, state),
    )

    assert response.status_code == 403

    assert response.json() == {"detail": "Administrator onboarding unavailable."}

    assert account_snapshot(user, state) == before
    assert snapshot() == counts_before
    assert issuer_step(issuer) == previous_step

    event = AuditEvent.objects.get(action=ISSUANCE_DENIED_ACTION)

    assert event.actor_id == issuer[1].account_id
    assert event.target_id == UUID(int=issuer[1].account_id)

    assert event.metadata == {
        "category": "target_unavailable",
        "target_attribution": "issuer",
    }

    assert not AuditEvent.objects.filter(action=ISSUED_ACTION).exists()


@pytest.mark.parametrize(
    "inconsistency",
    ["missing_password_history", "issued_timestamp", "expiry_timestamp"],
)
def test_new_administrator_readiness_requires_completed_password(
    issuer, enrolled_administrator, inconsistency
):
    from accounts.admin_services import administrator_is_ready

    user, state = enrolled_administrator

    user.set_password("Synthetic-Completed-Administrator-2026!")
    user.is_active = True
    user.password_change_required = False
    user.password_changed_at = timezone.now()
    user.temporary_password_issued_at = None
    user.temporary_password_expires_at = None
    user.save()

    state.initial_activation_pending = False
    state.save(update_fields=["initial_activation_pending"])

    assert administrator_is_ready(user, state)
    assert administrator_onboarding_status(user, state) == "active"

    if inconsistency == "missing_password_history":
        user.password_changed_at = None
    elif inconsistency == "issued_timestamp":
        user.temporary_password_issued_at = timezone.now()
    elif inconsistency == "expiry_timestamp":
        user.temporary_password_expires_at = timezone.now()

    # Persist only the missing-history case. Inconsistent temporary
    # timestamps are already prohibited by the database constraint.
    # Evaluate those cases in memory as defense-in-depth checks.
    if inconsistency == "missing_password_history":
        user.save(update_fields=["password_changed_at"])

    assert not administrator_is_ready(user, state)
    assert administrator_onboarding_status(user, state) == "review_required"


def test_existing_administrator_readiness_remains_compatible(issuer):
    from accounts.admin_services import administrator_is_ready

    state = issuer[1]
    state.refresh_from_db()
    user = state.account

    assert state.provisioning_origin == "existing"

    user.password_changed_at = None
    user.save(update_fields=["password_changed_at"])

    assert administrator_is_ready(user, state)


def test_complete_administrator_first_login_lifecycle(issuer, pending_administrator):
    from accounts.admin_services import administrator_is_ready
    from accounts.session_security import (
        MFA_SESSION_KEY,
        SESSION_REVISION_KEY,
    )

    login_url = "/api/v1/auth/login/"
    csrf_url = "/api/v1/auth/csrf/"
    change_url = "/api/v1/auth/password-change/"
    session_url = "/api/v1/session/"
    overview_url = "/api/v1/administration/overview/"
    status_url = "/api/v1/administration/mfa/status/"
    verify_url = "/api/v1/administration/mfa/verify/"
    accounts_url = "/api/v1/administration/accounts/"

    user, state = pending_administrator
    issuer_client, _, _, clock = issuer

    assert not user.is_active
    assert not user.has_usable_password()
    assert not administrator_is_ready(user, state)

    # Trusted-operator enrollment must not activate the identity.
    secret = enroll_pending(issuer, pending_administrator)
    totp = pyotp.TOTP(secret)

    user.refresh_from_db()
    state.refresh_from_db()

    assert not user.is_active
    assert not user.has_usable_password()
    assert administrator_onboarding_status(user, state) == "credentials_pending"

    # Issue the initial temporary credential through the dedicated API.
    issued = post(
        issuer_client,
        credential_endpoint(user.pk),
        issuance_payload(issuer, state),
    )
    assert issued.status_code == 200
    assert "no-store" in issued["Cache-Control"]

    temporary = issued.json()["temporary_password"]
    replacement = "Synthetic-New-Administrator-Password-2026!"

    user.refresh_from_db()
    state.refresh_from_db()
    issued_revision = state.revision

    assert user.is_active
    assert user.password_change_required
    assert not administrator_is_ready(user, state)

    def login_attempt(password):
        client = Client(enforce_csrf_checks=True)
        assert client.get(csrf_url).status_code == 200

        response = post(
            client,
            login_url,
            {"username": user.username, "password": password},
        )

        return client, response

    client, login_response = login_attempt(temporary)
    assert login_response.status_code == 200

    other, other_login = login_attempt(temporary)
    assert other_login.status_code == 200

    assert client.session[SESSION_REVISION_KEY] == issued_revision
    assert client.get(session_url).status_code == 200

    assert client.get(status_url).json() == {
        "enrolled": True,
        "verified": False,
        "challenge_valid": True,
    }

    # Direct workspace access and password replacement before MFA fail.
    assert client.get(overview_url).status_code == 403
    assert client.get(accounts_url).status_code == 403

    password_payload = {
        "current_password": temporary,
        "new_password": replacement,
        "confirmation": replacement,
    }

    before_denial = account_snapshot(user, state)

    denied = post(client, change_url, password_payload)
    assert denied.status_code == 403
    assert account_snapshot(user, state) == before_denial

    # Advance beyond the enrollment step.
    clock[0] += 30
    first_code = totp.at(clock[0])
    before_mfa_session = client.session.session_key

    verified = post(client, verify_url, {"code": first_code})
    assert verified.status_code == 200
    assert client.session.session_key != before_mfa_session
    assert client.get(status_url).json()["verified"] is True

    # MFA alone must not bypass mandatory password replacement.
    assert client.get(overview_url).status_code == 403
    assert client.get(accounts_url).status_code == 403

    before_change_session = client.session.session_key

    mfa_before = AdministratorMFA.objects.filter(authorization=state).values().get()

    changed = post(client, change_url, password_payload)
    assert changed.status_code == 200

    user.refresh_from_db()
    state.refresh_from_db()

    assert user.is_active
    assert not user.password_change_required
    assert user.password_changed_at is not None
    assert user.temporary_password_issued_at is None
    assert user.temporary_password_expires_at is None
    assert not user.check_password(temporary)
    assert user.check_password(replacement)

    assert state.revision == issued_revision + 1
    assert state.role == "system_admin"
    assert state.provisioning_origin == "administrator_identity"
    assert not state.initial_activation_pending
    assert not state.capability_grants.exists()

    assert AdministratorMFA.objects.filter(authorization=state).values().get() == mfa_before

    assert administrator_is_ready(user, state)
    assert administrator_onboarding_status(user, state) == "active"

    assert client.session.session_key != before_change_session
    assert client.session[SESSION_REVISION_KEY] == state.revision
    assert MFA_SESSION_KEY not in client.session

    # Previous authenticated sessions cannot retain access.
    assert other.get(session_url).status_code in {401, 403}
    assert other.get(overview_url).status_code in {401, 403}

    # The replaced temporary password cannot authenticate again.
    _, rejected_login = login_attempt(temporary)
    assert rejected_login.status_code in {400, 401, 403}

    assert client.get(status_url).json() == {
        "enrolled": True,
        "verified": False,
        "challenge_valid": True,
    }

    assert client.get(overview_url).status_code == 403

    # Previously consumed MFA codes must remain unusable.
    replay = post(client, verify_url, {"code": first_code})
    assert replay.status_code == 403

    # Avoid adjacent-step numeric collisions in synthetic TOTP tests.
    for _ in range(10):
        clock[0] += 30
        fresh = totp.at(clock[0])
        if fresh != first_code:
            break
    else:
        pytest.fail("Unable to select a distinct MFA code.", pytrace=False)

    verified_again = post(client, verify_url, {"code": fresh})
    assert verified_again.status_code == 200
    assert client.get(status_url).json()["verified"] is True

    # Administration access becomes available only after the full flow.
    assert client.get(overview_url).status_code == 200
    assert client.get(accounts_url).status_code == 200

    # Operational resident records remain outside administrator authority.
    assert client.get("/api/v1/residents/").status_code == 403

    assert (
        AuditEvent.objects.filter(
            action="accounts.password_changed",
            actor_id=user.pk,
            target_id=UUID(int=user.pk),
        ).count()
        == 1
    )

    # A permanent password works, but a new session requires MFA again.
    fresh_client, permanent_login = login_attempt(replacement)
    assert permanent_login.status_code == 200
    assert fresh_client.get(status_url).json()["verified"] is False
    assert fresh_client.get(overview_url).status_code == 403


def test_new_administrator_readiness_rejects_capability_grants(
    enrolled_administrator,
):
    from accounts.admin_services import administrator_is_ready
    from accounts.capabilities import Capability

    user, state = enrolled_administrator

    user.set_password("Synthetic-Completed-Administrator-2026!")
    user.is_active = True
    user.password_change_required = False
    user.password_changed_at = timezone.now()
    user.temporary_password_issued_at = None
    user.temporary_password_expires_at = None
    user.save()

    state.initial_activation_pending = False
    state.save(update_fields=["initial_activation_pending"])

    assert administrator_is_ready(user, state)
    assert administrator_onboarding_status(user, state) == "active"

    grant = state.capability_grants.create(
        capability=Capability.RESIDENT_VIEW,
    )

    assert not administrator_is_ready(user, state)
    assert administrator_onboarding_status(user, state) == "review_required"

    grant.delete()

    assert administrator_is_ready(user, state)
    assert administrator_onboarding_status(user, state) == "active"


@pytest.fixture
def enrollment_cli(monkeypatch):
    from io import StringIO

    from django.core.management import call_command

    from accounts.management.commands import enroll_admin_mfa

    monkeypatch.setattr(
        enroll_admin_mfa.sys.stdin,
        "isatty",
        lambda: True,
    )
    monkeypatch.setattr(
        enroll_admin_mfa.sys.stdout,
        "isatty",
        lambda: True,
    )

    output = StringIO()
    secret = generate_secret()

    monkeypatch.setattr(
        enroll_admin_mfa,
        "generate_secret",
        lambda: secret,
    )

    def run(username):
        call_command(
            "enroll_admin_mfa",
            username,
            stdout=output,
            stderr=StringIO(),
            no_color=True,
        )

    return enroll_admin_mfa, run, output, secret


def test_cli_pending_administrator_enrollment(
    issuer, pending_administrator, enrollment_cli, monkeypatch
):
    command, run, output, secret = enrollment_cli
    user, state = pending_administrator
    previous_revision = state.revision

    monkeypatch.setattr(
        command,
        "getpass",
        lambda prompt: pyotp.TOTP(secret).at(issuer[3][0]),
    )

    run(user.username)

    user.refresh_from_db()
    state.refresh_from_db()

    credential = AdministratorMFA.objects.get(authorization=state)

    assert credential.confirmed_at is not None
    assert credential.last_accepted_step is not None
    assert decrypt_secret(state.pk, credential.encrypted_secret) == secret

    assert secret.encode("ascii") not in bytes(credential.encrypted_secret)

    assert state.revision == previous_revision + 1
    assert state.initial_activation_pending
    assert not user.is_active
    assert not user.has_usable_password()
    assert not user.password_change_required

    assert administrator_onboarding_status(user, state) == "credentials_pending"

    assert administrator_credential_eligible(user, state)
    assert not administrator_enrollment_eligible(user, state)

    assert "Authenticator enrolled." in output.getvalue()


@pytest.mark.parametrize("stream", ["stdin", "stdout"])
def test_cli_requires_interactive_terminal(
    pending_administrator, enrollment_cli, monkeypatch, stream
):
    from django.core.management.base import CommandError

    command, run, output, secret = enrollment_cli
    user, state = pending_administrator
    before = account_snapshot(user, state)

    monkeypatch.setattr(
        getattr(command.sys, stream),
        "isatty",
        lambda: False,
    )

    with pytest.raises(
        CommandError,
        match="private interactive terminal",
    ):
        run(user.username)

    assert account_snapshot(user, state) == before
    assert secret not in output.getvalue()


def test_cli_rejects_invalid_confirmation(
    issuer, pending_administrator, enrollment_cli, monkeypatch
):
    from django.core.management.base import CommandError

    command, run, output, secret = enrollment_cli
    user, state = pending_administrator
    before = account_snapshot(user, state)
    totp = pyotp.TOTP(secret)

    valid = {totp.at(issuer[3][0] + offset) for offset in (-30, 0, 30)}

    invalid = next(f"{value:06d}" for value in range(10) if f"{value:06d}" not in valid)

    monkeypatch.setattr(
        command,
        "getpass",
        lambda prompt: invalid,
    )

    with pytest.raises(CommandError, match="Enrollment failed"):
        run(user.username)

    assert account_snapshot(user, state) == before
    assert "Authenticator enrolled." not in output.getvalue()


@pytest.mark.parametrize(
    "interruption",
    [EOFError, KeyboardInterrupt],
)
def test_cli_cancelled_enrollment_preserves_identity(
    pending_administrator,
    enrollment_cli,
    monkeypatch,
    interruption,
):
    from django.core.management.base import CommandError

    command, run, output, _ = enrollment_cli
    user, state = pending_administrator
    before = account_snapshot(user, state)

    def cancel(prompt):
        raise interruption()

    monkeypatch.setattr(command, "getpass", cancel)

    with pytest.raises(CommandError, match="Enrollment cancelled"):
        run(user.username)

    assert account_snapshot(user, state) == before
    assert "Authenticator enrolled." not in output.getvalue()


def test_cli_preserves_existing_authenticator(enrolled_administrator, enrollment_cli):
    from django.core.management.base import CommandError

    _, run, output, secret = enrollment_cli
    user, state = enrolled_administrator
    before = account_snapshot(user, state)

    with pytest.raises(CommandError):
        run(user.username)

    assert account_snapshot(user, state) == before
    assert secret not in output.getvalue()


@pytest.mark.parametrize(
    "target_kind",
    ["missing", "unmanaged", "operational"],
)
def test_cli_rejects_ineligible_account(enrollment_cli, target_kind):
    from django.core.management.base import CommandError

    _, run, output, secret = enrollment_cli
    username = "synthetic-cli-ineligible"

    if target_kind != "missing":
        user = User.objects.create_user(
            username=username,
            password="Synthetic-CLI-Password-2026!",
        )

        if target_kind == "operational":
            AccountAuthorization.objects.create(
                account=user,
                role="barangay_staff",
            )

    before = snapshot()

    with pytest.raises(
        CommandError,
        match="Eligible administrator unavailable",
    ):
        run(username)

    assert snapshot() == before
    assert secret not in output.getvalue()


def test_cli_encryption_failure_prevents_disclosure(
    pending_administrator, enrollment_cli, monkeypatch
):
    from django.core.management.base import CommandError

    _, run, output, secret = enrollment_cli
    user, state = pending_administrator
    before = account_snapshot(user, state)

    monkeypatch.delenv("BIMS_MFA_ENCRYPTION_KEY")

    with pytest.raises(
        CommandError,
        match="MFA encryption unavailable",
    ):
        run(user.username)

    assert account_snapshot(user, state) == before
    assert secret not in output.getvalue()


def test_cli_rejects_revision_changed_during_confirmation(
    issuer, pending_administrator, enrollment_cli, monkeypatch
):
    from django.core.management.base import CommandError

    command, run, output, secret = enrollment_cli
    user, state = pending_administrator
    previous_revision = state.revision

    def change_revision(prompt):
        AccountAuthorization.objects.filter(pk=state.pk).update(revision=previous_revision + 1)

        return pyotp.TOTP(secret).at(issuer[3][0])

    monkeypatch.setattr(
        command,
        "getpass",
        change_revision,
    )

    with pytest.raises(CommandError, match="Enrollment failed"):
        run(user.username)

    user.refresh_from_db()
    state.refresh_from_db()

    assert state.revision == previous_revision + 1
    assert state.initial_activation_pending
    assert not user.is_active
    assert not user.has_usable_password()

    assert not AdministratorMFA.objects.filter(authorization=state).exists()

    assert administrator_enrollment_eligible(user, state)
    assert "Authenticator enrolled." not in output.getvalue()
