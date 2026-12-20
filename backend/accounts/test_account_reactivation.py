"""Controlled account reactivation security acceptance."""

from datetime import timedelta

import pyotp
import pytest
from cryptography.fernet import Fernet
from django.test import Client
from django.utils import timezone

from accounts.capabilities import Role
from accounts.mfa import enroll_administrator, generate_secret
from accounts.models import AccountAuthorization, AdministratorMFA, User
from accounts.session_security import MFA_SESSION_KEY
from accounts.test_mfa_http import VERIFY, post
from audit.models import AuditEvent

pytestmark = pytest.mark.django_db

FIXED_TIME = 1800000000
PASSWORD = "Synthetic-Reactivation-Password-2026!"
REASON = "Identity and eligibility reviewed for return to duty."


@pytest.fixture(autouse=True)
def environment(settings, monkeypatch):
    settings.ROOT_URLCONF = "accounts.test_admin_http"
    monkeypatch.setenv(
        "BIMS_MFA_ENCRYPTION_KEY",
        Fernet.generate_key().decode("ascii"),
    )


def login_account(user):
    client = Client(enforce_csrf_checks=True)

    response = client.get("/api/v1/auth/csrf/")
    assert response.status_code == 200

    response = post(
        client,
        "/api/v1/auth/login/",
        {
            "username": user.username,
            "password": PASSWORD,
        },
    )

    assert response.status_code == 200
    return client


@pytest.fixture
def issuer(monkeypatch):
    clock = [FIXED_TIME]

    monkeypatch.setattr(
        "accounts.mfa.time",
        lambda: clock[0],
    )

    user = User.objects.create_user(
        username="synthetic-reactivation-issuer",
        password=PASSWORD,
    )

    state = AccountAuthorization.objects.create(
        account=user,
        role=Role.SYSTEM_ADMIN,
    )

    secret = generate_secret()
    totp = pyotp.TOTP(secret)

    assert enroll_administrator(
        account_id=user.pk,
        secret=secret,
        code=totp.at(FIXED_TIME - 30),
    )

    client = login_account(user)

    assert (
        post(
            client,
            VERIFY,
            {"code": totp.at(FIXED_TIME)},
        ).status_code
        == 200
    )

    clock[0] += 30
    state.refresh_from_db()

    return client, state, totp, clock


@pytest.fixture
def target():
    user = User.objects.create_user(
        username="synthetic-reactivation-target",
        password=PASSWORD,
        is_active=False,
    )

    AccountAuthorization.objects.create(
        account=user,
        role=Role.BARANGAY_STAFF,
        inactive_reason="deactivated",
        inactive_since=timezone.now(),
    )

    return user


def endpoint(user):
    return f"/api/v1/administration/accounts/{user.pk}/reactivate/"


def payload(issuer, **overrides):
    _, _, totp, clock = issuer

    return {
        "reason": REASON,
        "code": totp.at(clock[0]),
        "review_confirmed": True,
        **overrides,
    }


def snapshot(user):
    user.refresh_from_db()

    state = AccountAuthorization.objects.get(
        account=user,
    )

    return (
        user.password,
        user.is_active,
        user.password_change_required,
        user.temporary_password_issued_at,
        user.temporary_password_expires_at,
        user.password_changed_at,
        state.role,
        state.revision,
        state.initial_activation_pending,
        state.inactive_reason,
        state.inactive_since,
    )


@pytest.mark.parametrize(
    "reason",
    ["deactivated", "role_changed", "review_required"],
)
def test_reviewed_reactivation_success(issuer, target, reason):
    client, administrator, _, _ = issuer

    state = target.authorization_state
    state.inactive_reason = reason
    state.inactive_since = None if reason == "review_required" else timezone.now()
    state.save(
        update_fields=["inactive_reason", "inactive_since"],
    )

    original_revision = state.revision
    original_role = state.role
    original_binding = dict(client.session[MFA_SESSION_KEY])

    credential = AdministratorMFA.objects.get(
        authorization=administrator,
    )
    original_step = credential.last_accepted_step

    request_payload = payload(issuer)

    response = post(
        client,
        endpoint(target),
        request_payload,
    )

    assert response.status_code == 200
    assert "no-store" in response["Cache-Control"]
    assert "Cookie" in response["Vary"]

    temporary = response.json()["temporary_password"]

    target.refresh_from_db()
    state.refresh_from_db()
    credential.refresh_from_db()

    assert target.is_active
    assert target.password_change_required
    assert target.check_password(temporary)
    assert not target.check_password(PASSWORD)
    assert target.password != temporary

    assert target.temporary_password_expires_at - target.temporary_password_issued_at == timedelta(
        hours=24
    )

    assert state.role == original_role
    assert state.revision == original_revision + 1
    assert not state.initial_activation_pending
    assert state.inactive_reason is None
    assert state.inactive_since is None

    assert credential.last_accepted_step > original_step
    assert client.session[MFA_SESSION_KEY] == original_binding

    assert temporary not in str(list(AuditEvent.objects.values()))


@pytest.mark.parametrize(
    "overrides",
    [
        {"reason": ""},
        {"reason": "short"},
        {"reason": "x" * 501},
        {"review_confirmed": False},
        {"code": ""},
        {"code": "12345"},
        {"code": "abcdef"},
        {"code": "１２３４５６"},
    ],
)
def test_invalid_reactivation_payload(issuer, target, overrides):
    before = snapshot(target)

    response = post(
        issuer[0],
        endpoint(target),
        payload(issuer, **overrides),
    )

    assert response.status_code == 400
    assert "temporary_password" not in response.json()
    assert snapshot(target) == before


@pytest.mark.parametrize(
    "condition",
    [
        "active",
        "pending",
        "inconsistent",
        "unclassified",
        "system_administrator",
    ],
)
def test_ineligible_target_denied(issuer, target, condition):
    state = target.authorization_state

    if condition == "active":
        target.is_active = True
        state.inactive_reason = None
        state.inactive_since = None

    elif condition == "pending":
        target.set_unusable_password()
        state.initial_activation_pending = True
        state.inactive_reason = None
        state.inactive_since = None

    elif condition == "inconsistent":
        target.is_active = True

    elif condition == "unclassified":
        state.inactive_reason = None
        state.inactive_since = None

    elif condition == "system_administrator":
        state.role = Role.SYSTEM_ADMIN

    target.save()
    state.save()

    before = snapshot(target)

    response = post(
        issuer[0],
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 403
    assert "temporary_password" not in response.json()
    assert snapshot(target) == before


@pytest.mark.parametrize(
    "condition",
    ["incorrect", "expired", "replayed"],
)
def test_invalid_operation_mfa_denied(issuer, target, condition):
    client, administrator, totp, clock = issuer

    if condition == "incorrect":
        valid = {totp.at(clock[0] + offset) for offset in (-60, -30, 0, 30, 60)}
        code = next(f"{value:06d}" for value in range(100) if f"{value:06d}" not in valid)

    elif condition == "expired":
        code = totp.at(clock[0] - 300)

    else:
        code = totp.at(FIXED_TIME)

    before = snapshot(target)

    credential = AdministratorMFA.objects.get(
        authorization=administrator,
    )
    original_step = credential.last_accepted_step

    response = post(
        client,
        endpoint(target),
        payload(issuer, code=code),
    )

    assert response.status_code == 403
    assert "temporary_password" not in response.json()
    assert snapshot(target) == before

    credential.refresh_from_db()
    assert credential.last_accepted_step == original_step


def test_reactivation_requires_csrf(issuer, target):
    before = snapshot(target)

    response = post(
        issuer[0],
        endpoint(target),
        payload(issuer),
        csrf=False,
    )

    assert response.status_code == 403
    assert snapshot(target) == before


def test_reactivation_requires_verified_session(issuer, target):
    _, administrator, _, _ = issuer
    client = login_account(administrator.account)

    before = snapshot(target)

    response = post(
        client,
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 403
    assert snapshot(target) == before


def test_operation_code_cannot_reactivate_second_account(issuer, target):
    second = User.objects.create_user(
        username="synthetic-second-reactivation-target",
        password=PASSWORD,
        is_active=False,
    )

    AccountAuthorization.objects.create(
        account=second,
        role=Role.BARANGAY_STAFF,
        inactive_reason="deactivated",
        inactive_since=timezone.now(),
    )

    before = snapshot(second)
    request_payload = payload(issuer)

    first_response = post(
        issuer[0],
        endpoint(target),
        request_payload,
    )

    assert first_response.status_code == 200

    second_response = post(
        issuer[0],
        endpoint(second),
        request_payload,
    )

    assert second_response.status_code == 403
    assert "temporary_password" not in second_response.json()
    assert snapshot(second) == before


@pytest.mark.parametrize(
    "field,value",
    [
        ("reason", 1234567890),
        ("reason", None),
        ("code", 123456),
        ("review_confirmed", "true"),
        ("review_confirmed", 1),
        ("unexpected_field", True),
    ],
)
def test_reactivation_strict_request_types(issuer, target, field, value):
    before = snapshot(target)
    request_payload = payload(issuer)
    request_payload[field] = value

    response = post(
        issuer[0],
        endpoint(target),
        request_payload,
    )

    assert response.status_code == 400
    assert "temporary_password" not in response.json()
    assert snapshot(target) == before


@pytest.mark.parametrize(
    "field",
    ["reason", "code", "review_confirmed"],
)
def test_reactivation_required_fields(issuer, target, field):
    before = snapshot(target)
    request_payload = payload(issuer)
    del request_payload[field]

    response = post(
        issuer[0],
        endpoint(target),
        request_payload,
    )

    assert response.status_code == 400
    assert "temporary_password" not in response.json()
    assert snapshot(target) == before


def test_unmanaged_account_reactivation_denied(issuer):
    user = User.objects.create_user(
        username="synthetic-unmanaged-reactivation",
        password=PASSWORD,
        is_active=False,
    )

    original_hash = user.password

    response = post(
        issuer[0],
        endpoint(user),
        payload(issuer),
    )

    assert response.status_code == 403
    assert "temporary_password" not in response.json()

    user.refresh_from_db()

    assert not user.is_active
    assert user.password == original_hash
    assert not AccountAuthorization.objects.filter(
        account=user,
    ).exists()


def test_self_reactivation_denied(issuer):
    client, administrator, _, _ = issuer
    before = snapshot(administrator.account)

    response = post(
        client,
        endpoint(administrator.account),
        payload(issuer),
    )

    assert response.status_code == 403
    assert "temporary_password" not in response.json()
    assert snapshot(administrator.account) == before


def test_reactivation_audit_metadata(issuer, target):
    client, administrator, _, _ = issuer

    request_payload = payload(issuer)

    response = post(
        client,
        endpoint(target),
        request_payload,
    )

    assert response.status_code == 200

    event = AuditEvent.objects.get(
        action="accounts.admin.reactivate",
        actor=administrator.account,
    )

    state = AccountAuthorization.objects.get(account=target)

    assert event.metadata["reason"] == REASON
    assert event.metadata["outcome"] == "success"
    assert event.metadata["review_confirmed"] is True
    assert event.metadata["revision"] == state.revision
    assert event.metadata["role"] == state.role
    assert event.metadata["previous_inactive_reason"] == "deactivated"

    audit_content = str(list(AuditEvent.objects.values()))

    if response.json()["temporary_password"] in audit_content:
        pytest.fail("Temporary credential leaked into audit data.", pytrace=False)

    if request_payload["code"] in audit_content:
        pytest.fail("Authenticator code leaked into audit data.", pytrace=False)


def test_reactivation_rolls_back_on_audit_failure(issuer, target, monkeypatch):
    from accounts import credentials

    client, administrator, _, _ = issuer

    before = snapshot(target)
    audit_count = AuditEvent.objects.count()

    credential = AdministratorMFA.objects.get(
        authorization=administrator,
    )

    original_step = credential.last_accepted_step
    original_record = credentials.record_event

    def fail_reactivation_audit(*args, **kwargs):
        if kwargs.get("action") == "accounts.admin.reactivate":
            raise RuntimeError("Synthetic audit failure")

        return original_record(*args, **kwargs)

    monkeypatch.setattr(
        credentials,
        "record_event",
        fail_reactivation_audit,
    )

    client.raise_request_exception = False

    response = post(
        client,
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 500
    assert snapshot(target) == before

    credential.refresh_from_db()

    assert credential.last_accepted_step == original_step
    assert AuditEvent.objects.count() == audit_count


def test_reactivation_removes_exceptional_grants(issuer, target):
    from accounts.models import CapabilityGrant

    state = target.authorization_state

    capability = CapabilityGrant._meta.get_field("capability").choices[0][0]

    grant = CapabilityGrant.objects.create(
        authorization=state,
        capability=capability,
    )

    response = post(
        issuer[0],
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 200

    assert not CapabilityGrant.objects.filter(
        pk=grant.pk,
    ).exists()

    assert not state.capability_grants.exists()

    event = AuditEvent.objects.get(
        action="accounts.admin.reactivate",
    )

    assert event.metadata["removed_grants"] == 1


def test_reactivation_shared_mfa_account_budget(issuer, target):
    from django.conf import settings

    from common.rate_limits import Budget, consume

    client, administrator, _, _ = issuer

    before = snapshot(target)

    limit = settings.RATE_LIMITS["LIMITS"]["mfa_account"]

    for _ in range(limit):
        consume(
            [
                Budget(
                    "mfa_account",
                    str(administrator.account_id),
                ),
            ]
        )

    response = post(
        client,
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 429
    assert int(response["Retry-After"]) > 0
    assert "no-store" in response["Cache-Control"]
    assert "temporary_password" not in response.json()
    assert snapshot(target) == before


def test_reactivation_shared_mfa_ip_budget(issuer, target):
    from django.conf import settings

    from common.rate_limits import Budget, consume

    before = snapshot(target)

    limit = settings.RATE_LIMITS["LIMITS"]["mfa_ip"]

    for _ in range(limit):
        consume(
            [
                Budget("mfa_ip", "127.0.0.1"),
            ]
        )

    response = post(
        issuer[0],
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 429
    assert int(response["Retry-After"]) > 0
    assert "no-store" in response["Cache-Control"]
    assert "temporary_password" not in response.json()
    assert snapshot(target) == before


def test_reactivation_limiter_unavailable(issuer, target, monkeypatch):
    from accounts import admin_api
    from common.rate_limits import LimiterUnavailable

    before = snapshot(target)

    def unavailable(*args, **kwargs):
        raise LimiterUnavailable("Synthetic limiter outage")

    monkeypatch.setattr(
        admin_api,
        "consume",
        unavailable,
    )

    response = post(
        issuer[0],
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 503
    assert "no-store" in response["Cache-Control"]
    assert "temporary_password" not in response.json()
    assert snapshot(target) == before


def test_reactivation_mfa_service_unavailable(issuer, target, monkeypatch):
    from accounts import credentials
    from accounts.mfa import MFAUnavailable

    before = snapshot(target)

    def unavailable(*args, **kwargs):
        raise MFAUnavailable("Synthetic MFA outage")

    monkeypatch.setattr(
        credentials,
        "verify_administrator_code",
        unavailable,
    )

    response = post(
        issuer[0],
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 503
    assert "no-store" in response["Cache-Control"]
    assert "temporary_password" not in response.json()
    assert snapshot(target) == before


@pytest.mark.parametrize(
    "body",
    [
        [],
        ["invalid"],
        "invalid",
        123,
        True,
        None,
    ],
)
def test_reactivation_non_object_payload(issuer, target, body):
    import json

    client = issuer[0]
    before = snapshot(target)

    response = client.post(
        endpoint(target),
        data=json.dumps(body),
        content_type="application/json",
        HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value,
    )

    assert response.status_code == 400
    assert "no-store" in response["Cache-Control"]
    assert "temporary_password" not in response.json()
    assert snapshot(target) == before


def test_reactivation_rejects_stale_issuer_session(issuer, target):
    client, administrator, _, _ = issuer

    before = snapshot(target)

    administrator.revision += 1
    administrator.save(update_fields=["revision"])

    response = post(
        client,
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 401
    assert "no-store" in response["Cache-Control"]
    assert "temporary_password" not in response.json()
    assert snapshot(target) == before


def test_reactivation_rejects_legacy_privileged_target(issuer, target):
    target.is_staff = True
    target.save(update_fields=["is_staff"])

    before = snapshot(target)

    response = post(
        issuer[0],
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 403
    assert "temporary_password" not in response.json()
    assert snapshot(target) == before


def test_reactivation_invalidates_previous_session(issuer, target):
    from accounts.session_security import SESSION_REVISION_KEY

    state = target.authorization_state

    target.is_active = True
    target.save(update_fields=["is_active"])

    state.inactive_reason = None
    state.inactive_since = None
    state.save(
        update_fields=["inactive_reason", "inactive_since"],
    )

    previous_client = login_account(target)

    previous_revision = previous_client.session[SESSION_REVISION_KEY]

    assert (
        previous_client.get(
            "/api/v1/session/",
        ).status_code
        == 200
    )

    response = post(
        issuer[0],
        f"/api/v1/administration/accounts/{target.pk}/deactivate/",
        {},
    )

    assert response.status_code == 200

    response = post(
        issuer[0],
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 200

    state.refresh_from_db()
    target.refresh_from_db()

    assert state.revision > previous_revision

    from django.contrib.auth import SESSION_KEY

    response = previous_client.get("/api/v1/session/")

    assert response.status_code in {401, 403}

    assert "no-store" in response["Cache-Control"]

    assert not response.wsgi_request.user.is_authenticated

    assert SESSION_KEY not in previous_client.session

    assert SESSION_REVISION_KEY not in previous_client.session

    repeated = previous_client.get("/api/v1/session/")

    assert repeated.status_code in {401, 403}
    assert not repeated.wsgi_request.user.is_authenticated

    assert target.is_active


def test_reactivation_rejects_previous_password(issuer, target):
    response = post(
        issuer[0],
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 200

    client = Client(enforce_csrf_checks=True)
    client.get("/api/v1/auth/csrf/")

    response = post(
        client,
        "/api/v1/auth/login/",
        {
            "username": target.username,
            "password": PASSWORD,
        },
    )

    assert response.status_code == 401


def test_reactivated_account_requires_password_change(issuer, target):
    response = post(
        issuer[0],
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 200

    temporary = response.json()["temporary_password"]

    client = Client(enforce_csrf_checks=True)
    client.get("/api/v1/auth/csrf/")

    response = post(
        client,
        "/api/v1/auth/login/",
        {
            "username": target.username,
            "password": temporary,
        },
    )

    assert response.status_code == 200

    session = client.get("/api/v1/session/")

    assert session.status_code == 200
    assert session.json()["password_change_required"] is True

    blocked = client.get("/api/v1/residents/")

    assert blocked.status_code == 403
    assert blocked.json()["code"] == "password_change_required"


def test_reactivation_preserves_account_identity(issuer, target):
    original = (
        target.pk,
        target.username,
        target.date_joined,
        target.authorization_state.pk,
        target.authorization_state.role,
    )

    response = post(
        issuer[0],
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 200

    target.refresh_from_db()
    state = AccountAuthorization.objects.get(account=target)

    assert (
        target.pk,
        target.username,
        target.date_joined,
        state.pk,
        state.role,
    ) == original


def test_reactivation_restores_grants_on_rollback(issuer, target, monkeypatch):
    from accounts import credentials
    from accounts.models import CapabilityGrant

    state = target.authorization_state

    capability = CapabilityGrant._meta.get_field("capability").choices[0][0]

    grant = CapabilityGrant.objects.create(
        authorization=state,
        capability=capability,
    )

    before = snapshot(target)
    original_record = credentials.record_event

    def fail_audit(*args, **kwargs):
        if kwargs.get("action") == "accounts.admin.reactivate":
            raise RuntimeError("Synthetic rollback failure")

        return original_record(*args, **kwargs)

    monkeypatch.setattr(
        credentials,
        "record_event",
        fail_audit,
    )

    issuer[0].raise_request_exception = False

    response = post(
        issuer[0],
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 500
    assert snapshot(target) == before

    assert CapabilityGrant.objects.filter(
        pk=grant.pk,
        authorization=state,
        capability=capability,
    ).exists()


def test_reactivation_cannot_be_repeated_for_active_target(issuer, target):
    first = post(
        issuer[0],
        endpoint(target),
        payload(issuer),
    )

    assert first.status_code == 200

    before = snapshot(target)

    issuer[3][0] += 30

    second = post(
        issuer[0],
        endpoint(target),
        payload(issuer),
    )

    assert second.status_code == 403
    assert "temporary_password" not in second.json()
    assert snapshot(target) == before


def test_reactivation_attempt_budget_survives_rollback(issuer, target, monkeypatch):
    from django.conf import settings

    from accounts import credentials
    from common.rate_limits import Budget, consume

    client, administrator, _, _ = issuer

    original_record = credentials.record_event

    def fail_audit(*args, **kwargs):
        if kwargs.get("action") == "accounts.admin.reactivate":
            raise RuntimeError("Synthetic audit failure")

        return original_record(*args, **kwargs)

    monkeypatch.setattr(
        credentials,
        "record_event",
        fail_audit,
    )

    client.raise_request_exception = False

    before = snapshot(target)

    response = post(
        client,
        endpoint(target),
        payload(issuer),
    )

    assert response.status_code == 500
    assert snapshot(target) == before

    budget = Budget(
        "mfa_account",
        str(administrator.account_id),
    )

    limit = settings.RATE_LIMITS["LIMITS"]["mfa_account"]

    assert limit >= 2

    for _ in range(limit - 2):
        assert not consume([budget])

    assert consume([budget]) > 0


def test_reactivation_invalidates_previous_activation_token(issuer, target):
    from django.core.exceptions import ValidationError

    from accounts.activation import (
        activation_tokens,
        complete_activation,
    )

    client = issuer[0]
    state = target.authorization_state

    target.is_active = True
    target.save(update_fields=["is_active"])

    state.inactive_reason = None
    state.inactive_since = None
    state.save(
        update_fields=["inactive_reason", "inactive_since"],
    )

    base = f"/api/v1/administration/accounts/{target.pk}/"

    issued = post(client, base + "activation/", {})

    assert issued.status_code == 200

    old_token = issued.json()["activation_token"]

    target.refresh_from_db()
    state.refresh_from_db()

    assert state.initial_activation_pending
    assert not target.is_active

    if not activation_tokens.check_token(target, old_token):
        pytest.fail(
            "Initial synthetic activation token is invalid.",
            pytrace=False,
        )

    deactivated = post(
        client,
        base + "deactivate/",
        {},
    )

    assert deactivated.status_code == 200

    state.refresh_from_db()

    assert not state.initial_activation_pending
    assert state.inactive_reason == "deactivated"

    reactivated = post(
        client,
        endpoint(target),
        payload(issuer),
    )

    assert reactivated.status_code == 200

    target.refresh_from_db()
    state.refresh_from_db()

    assert target.is_active
    assert target.password_change_required
    assert not state.initial_activation_pending

    if activation_tokens.check_token(target, old_token):
        pytest.fail(
            "Previous activation token remains valid.",
            pytrace=False,
        )

    before = snapshot(target)
    audit_count = AuditEvent.objects.count()

    with pytest.raises(ValidationError):
        complete_activation(
            account_id=target.pk,
            token=old_token,
            password="Synthetic-New-Activation-Password-2026!",
        )

    assert snapshot(target) == before
    assert AuditEvent.objects.count() == audit_count
