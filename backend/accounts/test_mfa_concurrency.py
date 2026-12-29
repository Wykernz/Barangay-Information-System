"""Isolated PostgreSQL concurrency and Redis MFA acceptance."""

import os
import time
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID, uuid4

import pyotp
import pytest
from django.contrib.sessions.models import Session
from django.db import connection, connections

from accounts.capabilities import Role
from accounts.mfa import enroll_administrator, generate_secret
from accounts.models import AccountAuthorization, User
from accounts.test_admin_http import login_account
from accounts.test_mfa_http import (
    OVERVIEW,
    STATUS,
    VERIFY,
    administrator,
    enrolled,
    environment,
    post,
)
from audit.models import AuditEvent
from common.rate_limit_settings import load_rate_limits

__all__ = ["administrator", "enrolled", "environment"]


@pytest.fixture
def redis_limits(settings, isolated_rate_limits):
    """Override the global local-memory test configuration explicitly."""
    url = os.environ.get("BIMS_RATE_LIMIT_REDIS_URL")

    if not url:
        pytest.skip("Requires isolated Redis acceptance runtime")

    settings.RATE_LIMITS = load_rate_limits(
        {
            "BIMS_RATE_LIMIT_BACKEND": "redis",
            "BIMS_RATE_LIMIT_REDIS_URL": url,
        },
        debug=False,
    )

    assert settings.RATE_LIMITS["BACKEND"] == "redis"


@pytest.fixture
def _django_db_helper(request):
    """Use committed records only for the isolated replay test."""
    if request.node.name != (
        "test_concurrent_code_replay_accepts_only_one_session"
    ):
        request.getfixturevalue("_django_db_helper")
        yield
        return

    assert os.environ.get("BIMS_ISOLATED_CONCURRENCY") == "1"

    request.getfixturevalue("django_db_setup")
    blocker = request.getfixturevalue("django_db_blocker")

    with blocker.unblock():
        assert connection.vendor == "postgresql"
        assert connection.get_autocommit()
        assert connection.settings_dict["HOST"] == "127.0.0.1"
        assert str(connection.settings_dict["PORT"]) not in {
            "5432",
            "55432",
        }

        with connection.cursor() as cursor:
            cursor.execute("SELECT current_database()")
            assert cursor.fetchone()[0] == "test_bims_test_base"

        yield


@pytest.fixture
def committed_administrator(
    django_db_setup,
    django_db_blocker,
    environment,
    redis_limits,
):
    """Create committed synthetic records without TRUNCATE teardown."""
    with django_db_blocker.unblock():
        assert connection.vendor == "postgresql"
        assert str(connection.settings_dict["PORT"]) not in {
            "5432",
            "55432",
        }

        with connection.cursor() as cursor:
            cursor.execute("SELECT current_database()")
            assert cursor.fetchone()[0].startswith("test_")

        assert connection.get_autocommit()

        user = User.objects.create_user(
            username=f"synthetic-mfa-race-{uuid4().hex}",
            password="Synthetic-HTTP-password-2026!",
        )

        try:
            state = AccountAuthorization.objects.create(
                account=user,
                role=Role.SYSTEM_ADMIN,
            )

            secret = generate_secret()

            assert enroll_administrator(
                account_id=user.pk,
                secret=secret,
                code=pyotp.TOTP(secret).at(int(time.time()) - 30),
            )

            state.refresh_from_db()

            yield state, secret

        finally:
            session_keys = [
                session.session_key
                for session in Session.objects.all().iterator()
                if session.get_decoded().get("_auth_user_id") == str(user.pk)
            ]

            Session.objects.filter(
                session_key__in=session_keys,
            ).delete()

            AuditEvent.objects.filter(
                target_id=UUID(int=user.pk),
            ).delete()

            AuditEvent.objects.filter(actor_id=user.pk).delete()

            AccountAuthorization.objects.filter(
                account_id=user.pk,
            ).delete()

            user.delete()


@pytest.mark.django_db
def test_concurrent_code_replay_accepts_only_one_session(
    committed_administrator,
):
    state, secret = committed_administrator

    first = login_account(state.account)
    second = login_account(state.account)

    code = pyotp.TOTP(secret).now()
    barrier = Barrier(2, timeout=10)

    def attempt(client):
        connections.close_all()

        try:
            with connection.cursor() as cursor:
                cursor.execute("SET lock_timeout = '10s'")
                cursor.execute("SET statement_timeout = '15s'")
                cursor.execute("SELECT pg_backend_pid()")
                pid = cursor.fetchone()[0]

            barrier.wait()

            response = post(
                client,
                VERIFY,
                {"code": code},
            )

            return pid, response.status_code

        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=2) as executor:
        a = executor.submit(attempt, first)
        b = executor.submit(attempt, second)

        results = [
            a.result(timeout=30),
            b.result(timeout=30),
        ]

    assert results[0][0] != results[1][0]
    assert sorted(result[1] for result in results) == [200, 403]

    access = [
        first.get(OVERVIEW).status_code,
        second.get(OVERVIEW).status_code,
    ]

    assert sorted(access) == [200, 403]


@pytest.mark.django_db
def test_mfa_account_budget_blocks_correct_code(
    enrolled,
    settings,
    redis_limits,
):
    state, secret = enrolled
    client = login_account(state.account)

    assert settings.RATE_LIMITS["BACKEND"] == "redis"

    limit = settings.RATE_LIMITS["LIMITS"]["mfa_account"]

    for _ in range(limit):
        response = post(
            client,
            VERIFY,
            {"code": "invalid"},
        )

        assert response.status_code in (400, 403)

    response = post(
        client,
        VERIFY,
        {"code": pyotp.TOTP(secret).now()},
    )

    assert response.status_code == 429
    assert int(response["Retry-After"]) > 0
    assert "no-store" in response["Cache-Control"]

    assert client.get(STATUS).json()["verified"] is False
    assert client.get(OVERVIEW).status_code == 403


@pytest.mark.django_db
def test_rate_limit_backend_unavailable_denies_mfa(
    enrolled,
    settings,
    redis_limits,
):
    state, secret = enrolled
    client = login_account(state.account)

    original = settings.RATE_LIMITS

    settings.RATE_LIMITS = {
        **original,
        "BACKEND": "redis",
        "REDIS_URL": None,
    }

    try:
        response = post(
            client,
            VERIFY,
            {"code": pyotp.TOTP(secret).now()},
        )

        assert response.status_code == 503
        assert "no-store" in response["Cache-Control"]

    finally:
        settings.RATE_LIMITS = original

    assert client.get(STATUS).json()["verified"] is False
    assert client.get(OVERVIEW).status_code == 403
