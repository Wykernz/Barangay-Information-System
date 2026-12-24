"""Integrated synthetic administrator MFA HTTP acceptance."""

import time

import pyotp
import pytest
from cryptography.fernet import Fernet
from django.test import Client

from accounts.capabilities import Role
from accounts.mfa import enroll_administrator, generate_secret
from accounts.models import AccountAuthorization, User
from accounts.test_admin_http import login_account

pytestmark = pytest.mark.django_db

BASE = "/api/v1/administration/"
STATUS = BASE + "mfa/status/"
VERIFY = BASE + "mfa/verify/"
OVERVIEW = BASE + "overview/"
ACCOUNTS = BASE + "accounts/"
LOGOUT = "/api/v1/auth/logout/"


@pytest.fixture(autouse=True)
def environment(settings, monkeypatch):
    settings.ROOT_URLCONF = "accounts.test_admin_http"

    monkeypatch.setenv(
        "BIMS_MFA_ENCRYPTION_KEY",
        Fernet.generate_key().decode("ascii"),
    )


@pytest.fixture
def administrator():
    user = User.objects.create_user(
        username="synthetic-integrated-admin",
        password="Synthetic-HTTP-password-2026!",
    )

    return AccountAuthorization.objects.create(
        account=user,
        role=Role.SYSTEM_ADMIN,
    )


@pytest.fixture
def enrolled(administrator):
    secret = generate_secret()
    now = int(time.time())

    assert enroll_administrator(
        account_id=administrator.account_id,
        secret=secret,
        code=pyotp.TOTP(secret).at(now - 30),
    )

    administrator.refresh_from_db()

    return administrator, secret


def post(client, endpoint, payload, csrf=True):
    headers = {}

    if csrf:
        headers["HTTP_X_CSRFTOKEN"] = client.cookies["csrftoken"].value

    return client.post(
        endpoint,
        data=payload,
        content_type="application/json",
        **headers,
    )


def verify(client, secret):
    return post(
        client,
        VERIFY,
        {"code": pyotp.TOTP(secret).now()},
    )


def test_unenrolled_status(administrator):
    client = login_account(administrator.account)

    response = client.get(STATUS)

    assert response.status_code == 200
    assert response.json() == {
        "enrolled": False,
        "verified": False,
        "challenge_valid": True,
    }

    assert "no-store" in response["Cache-Control"]
    assert client.get(OVERVIEW).status_code == 403


def test_enrolled_status_before_verification(enrolled):
    state, _ = enrolled
    client = login_account(state.account)

    response = client.get(STATUS)

    assert response.status_code == 200
    assert response.json() == {
        "enrolled": True,
        "verified": False,
        "challenge_valid": True,
    }

    assert client.get(ACCOUNTS).status_code == 403


def test_successful_http_verification(enrolled):
    state, secret = enrolled
    client = login_account(state.account)

    previous_session = client.session.session_key

    response = verify(client, secret)

    assert response.status_code == 200
    assert "no-store" in response["Cache-Control"]

    assert client.session.session_key != previous_session

    assert client.get(STATUS).json() == {
        "enrolled": True,
        "verified": True,
        "challenge_valid": False,
    }

    assert client.get(OVERVIEW).status_code == 200
    assert client.get(ACCOUNTS).status_code == 200


def test_verification_requires_csrf(enrolled):
    state, secret = enrolled
    client = login_account(state.account)

    response = post(
        client,
        VERIFY,
        {"code": pyotp.TOTP(secret).now()},
        csrf=False,
    )

    assert response.status_code == 403
    assert client.get(STATUS).json()["verified"] is False


def test_incorrect_code_denies_access(enrolled):
    state, secret = enrolled
    client = login_account(state.account)

    now = int(time.time())
    totp = pyotp.TOTP(secret)

    valid = {totp.at(now + offset) for offset in (-60, -30, 0, 30, 60)}

    incorrect = next(f"{value:06d}" for value in range(100) if f"{value:06d}" not in valid)

    response = post(
        client,
        VERIFY,
        {"code": incorrect},
    )

    assert response.status_code == 403
    assert client.get(STATUS).json()["verified"] is False
    assert client.get(OVERVIEW).status_code == 403


def test_verification_is_session_specific(enrolled):
    state, secret = enrolled

    first = login_account(state.account)
    second = login_account(state.account)

    assert verify(first, secret).status_code == 200

    assert first.get(OVERVIEW).status_code == 200
    assert second.get(OVERVIEW).status_code == 403
    assert second.get(STATUS).json()["verified"] is False


def test_http_code_replay_rejected(enrolled):
    state, secret = enrolled

    first = login_account(state.account)
    second = login_account(state.account)

    payload = {"code": pyotp.TOTP(secret).now()}

    assert post(first, VERIFY, payload).status_code == 200
    assert post(second, VERIFY, payload).status_code == 403

    assert second.get(OVERVIEW).status_code == 403


def test_revision_revokes_verified_session(enrolled):
    state, secret = enrolled
    client = login_account(state.account)

    assert verify(client, secret).status_code == 200

    state.revision += 1
    state.save(update_fields=["revision"])

    assert client.get(OVERVIEW).status_code == 401
    assert client.get(OVERVIEW).status_code == 403


def test_logout_removes_verified_access(enrolled):
    state, secret = enrolled
    client = login_account(state.account)

    assert verify(client, secret).status_code == 200

    assert post(client, LOGOUT, {}).status_code == 200
    assert client.get(OVERVIEW).status_code == 403

    fresh = login_account(state.account)

    assert fresh.get(STATUS).json()["verified"] is False


def test_verified_administrator_can_create_unassigned_identity(enrolled):
    state, secret = enrolled
    client = login_account(state.account)

    assert verify(client, secret).status_code == 200

    response = post(
        client,
        ACCOUNTS,
        {
            "username": "synthetic-provisioned-staff",
            "display_name": "Synthetic Staff",
        },
    )

    assert response.status_code == 201

    account = User.objects.get(
        username="synthetic-provisioned-staff",
    )

    assert account.is_active is False
    assert account.has_usable_password() is False
    assert account.authorization_state.role is None
    assert account.authorization_state.provisioning_origin == "staff_identity"
    assert not account.authorization_state.initial_activation_pending


def test_verified_admin_still_cannot_read_residents(enrolled):
    state, secret = enrolled
    client = login_account(state.account)

    assert verify(client, secret).status_code == 200
    assert client.get("/api/v1/residents/").status_code == 403


def test_missing_encryption_key_denies_verification(
    enrolled,
    monkeypatch,
):
    state, secret = enrolled
    client = login_account(state.account)

    monkeypatch.delenv("BIMS_MFA_ENCRYPTION_KEY")

    assert verify(client, secret).status_code == 503
    assert client.get(OVERVIEW).status_code == 403


def test_anonymous_mfa_access_denied():
    client = Client()

    assert client.get(STATUS).status_code == 403

    assert (
        post(
            client,
            VERIFY,
            {"code": "123456"},
            csrf=False,
        ).status_code
        == 403
    )
