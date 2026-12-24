"""Committed synthetic race tests; never flush protected audit/GIS tables."""

import time
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pyotp
import pytest
from cryptography.fernet import Fernet
from django.db import connection, connections
from django.test import Client

from accounts.capabilities import Role
from accounts.mfa import enroll_administrator, generate_secret
from accounts.models import AccountAuthorization, User
from accounts.test_admin_http import login_account
from accounts.test_credentials import CHANGE, NEW, issue, login_temporary, payload
from accounts.test_mfa_http import post, verify


@pytest.fixture
def committed(django_db_setup, django_db_blocker, settings, monkeypatch):
    settings.ROOT_URLCONF = "accounts.test_admin_http"
    monkeypatch.setenv("BIMS_MFA_ENCRYPTION_KEY", Fernet.generate_key().decode())
    with django_db_blocker.unblock():
        assert connection.vendor == "postgresql"
        assert connection.settings_dict["NAME"].startswith("test_")
        assert str(connection.settings_dict["PORT"]) not in {"5432", "55432"}
        assert connection.get_autocommit()
        actor = User.objects.create_user(
            username=f"synthetic-issuer-{uuid4().hex}",
            password="Synthetic-HTTP-password-2026!",
        )
        AccountAuthorization.objects.create(account=actor, role=Role.SYSTEM_ADMIN)
        secret = generate_secret()
        assert enroll_administrator(
            account_id=actor.pk,
            secret=secret,
            code=pyotp.TOTP(secret).at(int(time.time()) - 30),
        )
        issuer = login_account(actor)
        assert verify(issuer, secret).status_code == 200
        user = User.objects.create_user(username=f"synthetic-target-{uuid4().hex}", password=NEW)
        AccountAuthorization.objects.create(account=user, role=Role.BARANGAY_STAFF)
        try:
            yield issuer, user
        finally:
            # Retain accountability; this whole cluster is disposable.
            User.objects.filter(pk__in=[actor.pk, user.pk]).update(is_active=False)


def concurrent(left, right):
    barrier = Barrier(2)

    def worker(operation):
        connections.close_all()
        try:
            barrier.wait(timeout=10)
            return operation()
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=2) as pool:
        a = pool.submit(worker, left)
        b = pool.submit(worker, right)
        return a.result(timeout=30), b.result(timeout=30)


def clone(client):
    result = Client(enforce_csrf_checks=True)
    result.cookies = client.cookies.copy()
    return result


def test_simultaneous_password_changes_accept_only_one(committed):
    issuer, user = committed
    password = issue(issuer, user).json()["temporary_password"]
    first, _ = login_temporary(user, password)
    second, _ = login_temporary(user, password)
    a, b = concurrent(
        lambda: post(first, CHANGE, payload(password, NEW + "A")),
        lambda: post(second, CHANGE, payload(password, NEW + "B")),
    )
    assert sorted([a.status_code, b.status_code]) == [200, 403]
    user.refresh_from_db()
    assert not user.password_change_required
    assert user.check_password(NEW + "A") != user.check_password(NEW + "B")


def test_reset_racing_password_change_never_clears_new_requirement(committed):
    issuer, user = committed
    password = issue(issuer, user).json()["temporary_password"]
    client, _ = login_temporary(user, password)
    changed, reset = concurrent(
        lambda: post(client, CHANGE, payload(password)),
        lambda: issue(clone(issuer), user),
    )
    assert changed.status_code in {200, 401, 403}
    assert reset.status_code == 200
    user.refresh_from_db()
    assert user.password_change_required
    assert user.check_password(reset.json()["temporary_password"])
    assert not user.check_password(NEW)


def test_simultaneous_reissues_leave_only_latest_credential(committed):
    issuer, user = committed
    a, b = concurrent(lambda: issue(clone(issuer), user), lambda: issue(clone(issuer), user))
    assert a.status_code == b.status_code == 200
    user.refresh_from_db()
    assert user.password_change_required
    assert user.check_password(a.json()["temporary_password"]) != user.check_password(
        b.json()["temporary_password"]
    )


@pytest.mark.parametrize("action", ["temporary-password", "activation"])
def test_recovery_racing_deactivation_cannot_reactivate(committed, action):
    issuer, user = committed
    recovered, deactivated = concurrent(
        lambda: post(clone(issuer), f"/api/v1/administration/accounts/{user.pk}/{action}/", {}),
        lambda: post(clone(issuer), f"/api/v1/administration/accounts/{user.pk}/deactivate/", {}),
    )
    assert recovered.status_code in {200, 403}
    assert deactivated.status_code == 200
    user.refresh_from_db()
    assert not user.is_active
    assert not user.authorization_state.initial_activation_pending
