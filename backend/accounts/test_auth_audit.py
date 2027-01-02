import uuid
from datetime import timedelta
from unittest.mock import patch

import pytest
from django.contrib.auth.models import Permission
from django.core.cache import cache
from django.test import Client
from django.utils import timezone

from audit.models import AuditEvent

pytestmark = pytest.mark.django_db


def _csrf_client() -> Client:
    client = Client(enforce_csrf_checks=True)
    client.get("/api/v1/auth/csrf/")
    return client


def _login(client: Client, username: str, password: str):
    return client.post(
        "/api/v1/auth/login/",
        data={"username": username, "password": password},
        content_type="application/json",
        HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value,
    )


def _logout(client: Client):
    return client.post(
        "/api/v1/auth/logout/",
        HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value,
    )


def test_login_succeeded_and_logout_record_sanitized_audit(django_user_model):
    cache.clear()
    password = "synthetic-valid-password-123"
    user = django_user_model.objects.create_user(
        username="synthetic-audit-staff",
        password=password,
    )
    client = _csrf_client()

    response = _login(client, user.username, password)
    assert response.status_code == 200

    succeeded = AuditEvent.objects.get(action="accounts.login_succeeded")
    assert succeeded.actor_id == user.pk
    assert succeeded.target_type == user._meta.label_lower
    assert succeeded.target_id == uuid.UUID(int=user.pk)
    assert succeeded.metadata == {"outcome": "succeeded"}
    assert password not in str(succeeded.metadata)

    client.get("/api/v1/auth/csrf/")
    response = _logout(client)
    assert response.status_code == 200

    signed_out = AuditEvent.objects.get(action="accounts.logout")
    assert signed_out.actor_id == user.pk
    assert signed_out.target_type == user._meta.label_lower
    assert signed_out.target_id == uuid.UUID(int=user.pk)
    assert signed_out.metadata == {"outcome": "succeeded"}


def test_failed_login_wrong_password_records_matched_user_without_secret(django_user_model):
    cache.clear()
    wrong_password = "synthetic-wrong-secret-password"
    user = django_user_model.objects.create_user(
        username="synthetic-fail-staff",
        password="synthetic-real-password",
    )
    client = _csrf_client()

    response = _login(client, user.username, wrong_password)
    assert response.status_code == 401

    failed = AuditEvent.objects.get(action="accounts.login_failed")
    assert failed.actor_id is None
    assert failed.target_type == user._meta.label_lower
    assert failed.target_id == uuid.UUID(int=user.pk)
    assert failed.metadata == {
        "outcome": "denied",
        "reason": "invalid_credentials",
        "account_matched": True,
    }
    assert wrong_password not in str(list(AuditEvent.objects.values()))


def test_failed_login_unknown_username_does_not_persist_raw_username(django_user_model):
    cache.clear()
    unknown_username = "synthetic-never-registered-secret-name"
    password = "synthetic-password"
    client = _csrf_client()

    response = _login(client, unknown_username, password)
    assert response.status_code == 401

    failed = AuditEvent.objects.get(action="accounts.login_failed")
    assert failed.actor_id is None
    assert failed.target_type == django_user_model._meta.label_lower
    assert failed.target_id == uuid.UUID(int=0)
    assert failed.metadata == {
        "outcome": "denied",
        "reason": "invalid_credentials",
        "account_matched": False,
    }
    audit_dump = str(list(AuditEvent.objects.values()))
    assert unknown_username not in audit_dump
    assert password not in audit_dump


def test_failed_login_expired_temporary_password(django_user_model):
    cache.clear()
    password = "synthetic-temp-password"
    now = timezone.now()
    user = django_user_model.objects.create_user(
        username="synthetic-expired-staff",
        password=password,
        password_change_required=True,
        temporary_password_issued_at=now - timedelta(hours=1),
        temporary_password_expires_at=now - timedelta(minutes=5),
    )
    client = _csrf_client()

    response = _login(client, user.username, password)
    assert response.status_code == 401

    failed = AuditEvent.objects.get(action="accounts.login_failed")
    assert failed.actor_id is None
    assert failed.target_id == uuid.UUID(int=user.pk)
    assert failed.metadata == {
        "outcome": "denied",
        "reason": "temporary_password_expired",
        "account_matched": True,
    }


def test_anonymous_logout_emits_no_audit_event():
    cache.clear()
    client = _csrf_client()
    before = AuditEvent.objects.count()

    response = _logout(client)
    assert response.status_code == 200
    assert AuditEvent.objects.count() == before


def test_rate_limited_login_emits_no_audit_event():
    cache.clear()
    client = _csrf_client()
    for _ in range(5):
        response = _login(client, "synthetic-ratelimit-user", "synthetic-wrong")
        assert response.status_code == 401

    count_before_429 = AuditEvent.objects.count()
    response = _login(client, "synthetic-ratelimit-user", "synthetic-wrong")
    assert response.status_code == 429
    assert AuditEvent.objects.count() == count_before_429


def test_login_transaction_rollback_emits_no_false_success_event(django_user_model):
    cache.clear()
    password = "synthetic-rollback-password"
    user = django_user_model.objects.create_user(
        username="synthetic-rollback-staff",
        password=password,
    )
    client = _csrf_client()
    client.raise_request_exception = False

    with patch("accounts.views.bind_authorization_session", side_effect=RuntimeError("boom")):
        response = _login(client, user.username, password)

    assert response.status_code == 500
    assert not AuditEvent.objects.filter(action="accounts.login_succeeded").exists()


def test_audit_events_api_returns_auth_events_without_metadata(django_user_model):
    cache.clear()
    password = "synthetic-api-password"
    viewer = django_user_model.objects.create_user(
        username="synthetic-audit-viewer",
        password=password,
    )
    viewer.user_permissions.add(Permission.objects.get(codename="view_auditevent"))
    client = _csrf_client()
    assert _login(client, viewer.username, password).status_code == 200

    response = client.get("/api/v1/audit/events/")
    assert response.status_code == 200
    rows = response.json()["results"]
    login_row = next(row for row in rows if row["action"] == "accounts.login_succeeded")
    assert "metadata" not in login_row
