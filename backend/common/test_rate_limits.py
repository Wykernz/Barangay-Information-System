"""SEC-01 tests use synthetic identities and isolated counters only."""

import ipaddress
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from django.core.cache import cache
from django.http import JsonResponse
from django.test import Client, RequestFactory

from common.rate_limit_middleware import ApiRateLimitMiddleware, client_ip, operation_scopes
from common.rate_limit_settings import load_rate_limits
from common.rate_limits import Budget, LimiterUnavailable, consume, private_key


def configure(settings, **limits):
    settings.RATE_LIMITS = {
        **settings.RATE_LIMITS,
        "LIMITS": {**settings.RATE_LIMITS["LIMITS"], **limits},
    }


def test_boundary_expiry_and_accurate_wait(monkeypatch):
    clock = Mock(return_value=100.0)
    monkeypatch.setattr("common.rate_limits.time.monotonic", clock)
    budget = [Budget("login_account", "synthetic-staff")]
    for _ in range(5):
        assert consume(budget) == 0
    assert consume(budget) == 60
    clock.return_value = 158.2
    assert consume(budget) == 2
    clock.return_value = 160.0
    assert consume(budget) == 0


def test_keys_do_not_contain_identifiers_or_passwords(settings):
    budget = Budget("login_account", "synthetic-account")
    key = private_key(budget)
    assert "synthetic-account" not in key
    assert key != private_key(Budget("login_ip", budget.identity))
    settings.SECRET_KEY = "synthetic-other-secret"
    assert key != private_key(budget)


def test_concurrent_attempts_are_atomic():
    budget = [Budget("login_account", "synthetic-concurrent")]
    with ThreadPoolExecutor(max_workers=20) as executor:
        waits = list(executor.map(lambda _: consume(budget), range(40)))
    assert waits.count(0) == 5
    assert all(1 <= wait <= 60 for wait in waits if wait)


def test_independent_users_and_cumulative_budgets(settings):
    configure(settings, authenticated=3, write=1)
    assert consume([Budget("authenticated", "1"), Budget("write", "1")]) == 0
    assert consume([Budget("authenticated", "1"), Budget("write", "1")]) > 0
    assert consume([Budget("authenticated", "2"), Budget("write", "2")]) == 0
    assert consume([Budget("authenticated", "1")]) == 0
    assert consume([Budget("authenticated", "1")]) > 0


def test_ip_budget_counts_attempts_even_when_account_is_blocked(settings):
    configure(settings, login_account=1, login_ip=3)
    assert consume([Budget("login_account", "a"), Budget("login_ip", "office")]) == 0
    assert consume([Budget("login_account", "a"), Budget("login_ip", "office")]) > 0
    assert consume([Budget("login_account", "a"), Budget("login_ip", "office")]) > 0
    assert consume([Budget("login_account", "b"), Budget("login_ip", "office")]) > 0
    assert consume([Budget("login_account", "c"), Budget("login_ip", "other")]) == 0


def test_local_capacity_fails_closed_without_evicting_live_limits(settings):
    settings.RATE_LIMITS = {**settings.RATE_LIMITS, "LOCAL_MAX_KEYS": 1}
    assert consume([Budget("write", "a")]) == 0
    with pytest.raises(LimiterUnavailable):
        consume([Budget("write", "b")])
    assert consume([Budget("write", "a")]) == 0


@pytest.mark.parametrize("source", ["HTTP_X_FORWARDED_FOR", "HTTP_FORWARDED", "HTTP_X_REAL_IP"])
def test_untrusted_forwarding_headers_do_not_change_identity(source):
    request = RequestFactory().get("/", REMOTE_ADDR="192.0.2.1", **{source: "198.51.100.2"})
    assert client_ip(request) == "192.0.2.1"


def test_trusted_single_proxy_and_ipv6(settings):
    settings.RATE_LIMITS = {
        **settings.RATE_LIMITS,
        "TRUSTED_PROXIES": (ipaddress.ip_network("127.0.0.1/32"),),
    }
    request = RequestFactory().get("/", HTTP_X_FORWARDED_FOR="2001:db8::1")
    assert client_ip(request) == "2001:db8::1"
    for value in ("", "bad", "192.0.2.1, 198.51.100.1"):
        request.META["HTTP_X_FORWARDED_FOR"] = value
        with pytest.raises(ValueError):
            client_ip(request)


def test_spoofed_headers_cannot_bypass_anonymous_limit(settings):
    configure(settings, anonymous=1)
    client = Client()
    assert client.get("/api/v1/auth/csrf/", HTTP_X_FORWARDED_FOR="192.0.2.1").status_code == 200
    response = client.get("/api/v1/auth/csrf/", HTTP_X_FORWARDED_FOR="192.0.2.2")
    assert response.status_code == 429
    assert 1 <= int(response["Retry-After"]) <= 60
    assert response["Cache-Control"] == "private, no-store"


def test_counter_failure_stops_view_before_side_effects(monkeypatch):
    middleware = ApiRateLimitMiddleware(lambda request: JsonResponse({}))
    request = RequestFactory().post("/api/v1/housing-locations/", {})
    request.user = SimpleNamespace(is_authenticated=True, pk=123)
    view = Mock()
    monkeypatch.setattr(
        "common.rate_limit_middleware.consume",
        Mock(side_effect=LimiterUnavailable),
    )
    response = middleware.process_view(request, view, (), {})
    assert response.status_code == 503
    assert "Retry-After" not in response
    view.assert_not_called()


def test_redis_failure_is_generic_and_never_falls_back(settings, monkeypatch, caplog):
    settings.RATE_LIMITS = {
        **settings.RATE_LIMITS,
        "BACKEND": "redis",
        "REDIS_URL": "redis://synthetic.invalid/0",
    }
    monkeypatch.setattr("common.rate_limits.redis_client", Mock(side_effect=OSError("secret")))
    with pytest.raises(LimiterUnavailable):
        consume([Budget("write", "synthetic")])
    assert "secret" not in caplog.text
    assert cache.get("sec01-local-counters") is None


def test_redis_adapter_uses_one_atomic_script_and_ceil_ttl(settings, monkeypatch):
    settings.RATE_LIMITS = {**settings.RATE_LIMITS, "BACKEND": "redis", "REDIS_URL": "redis://x"}
    backend = Mock()
    backend.eval.return_value = 1001
    monkeypatch.setattr("common.rate_limits.redis_client", Mock(return_value=backend))
    assert consume([Budget("login_account", "a"), Budget("login_ip", "b")]) == 2
    args = backend.eval.call_args.args
    assert args[1] == 2
    assert args[-3:] == (60000, 5, 60)


@pytest.mark.parametrize(
    "environment",
    [
        {"BIMS_RATE_LIMIT_WRITE": "0"},
        {"BIMS_RATE_LIMIT_GIS": "-1"},
        {"BIMS_RATE_LIMIT_PHOTO": "bad"},
        {"BIMS_RATE_LIMIT_LOGIN_ACCOUNT": "100001"},
        {"BIMS_RATE_LIMIT_BACKEND": "dummy"},
        {"BIMS_RATE_LIMIT_REDIS_URL": "http://example.test"},
        {"BIMS_RATE_LIMIT_REDIS_URL": "redis://host/0?socket_timeout=99"},
        {"BIMS_RATE_LIMIT_TRUSTED_PROXIES": "bad"},
    ],
)
def test_invalid_configuration_rejected(environment):
    with pytest.raises(ValueError):
        load_rate_limits(environment, debug=True)


def test_production_never_defaults_to_local_memory():
    assert load_rate_limits({}, debug=False)["BACKEND"] == "redis"
    with pytest.raises(ValueError, match="never use in production"):
        load_rate_limits({"BIMS_RATE_LIMIT_BACKEND": "local"}, debug=False)


def test_deployment_check_rejects_local_and_missing_redis_url(settings):
    from common.security_checks import rate_limit_deployment_checks

    assert [error.id for error in rate_limit_deployment_checks(None)] == ["security.E901"]
    settings.RATE_LIMITS = {**settings.RATE_LIMITS, "BACKEND": "redis", "REDIS_URL": ""}
    assert "security.E902" in {error.id for error in rate_limit_deployment_checks(None)}


def test_schema_exposes_rate_limit_and_unavailability_responses():
    from drf_spectacular.generators import SchemaGenerator

    schema = SchemaGenerator().get_schema(request=None, public=True)
    responses = schema["paths"]["/api/v1/residents/"]["get"]["responses"]
    assert responses["429"]["headers"]["Retry-After"]["schema"]["minimum"] == 1
    assert "503" in responses


def test_django_system_and_openapi_validation():
    from io import StringIO

    from django.core.management import call_command

    call_command("check", stdout=StringIO())
    call_command("spectacular", validate=True, stdout=StringIO())


def test_deploy_command_reports_local_counter_blocker():
    from io import StringIO

    from django.core.management import call_command
    from django.core.management.base import SystemCheckError

    with pytest.raises(SystemCheckError, match="security.E901"):
        call_command("check", deploy=True, stdout=StringIO(), stderr=StringIO())


@pytest.mark.django_db
def test_concurrent_http_login_attempts_stop_at_account_limit():
    from django.db import close_old_connections

    def attempt(index):
        # Unknown-user authentication only reads the committed empty schema.
        # No transaction-test flush: protected GIS history forbids TRUNCATE.
        close_old_connections()
        try:
            response = Client().post(
                "/api/v1/auth/login/",
                {
                    "username": "synthetic-concurrent-login",
                    "password": "synthetic-wrong",
                },
                content_type="application/json",
                REMOTE_ADDR=f"192.0.2.{index + 1}",
            )
            return response.status_code
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=12) as executor:
        statuses = list(executor.map(attempt, range(20)))
    assert statuses.count(401) == 5
    assert statuses.count(429) == 15


@pytest.mark.parametrize(
    ("path", "method", "scopes"),
    [
        ("/api/v1/residents/", "GET", []),
        ("/api/v1/residents/123/photo/", "GET", []),
        ("/api/v1/residents/123/", "PATCH", ["write"]),
        ("/api/v1/overview/", "GET", ["report"]),
        ("/api/v1/housing-locations/", "POST", ["write", "gis"]),
        ("/api/v1/gis/households/123/location/", "PUT", ["write", "gis"]),
        ("/api/v1/auth/logout/", "POST", []),
    ],
)
def test_operation_scope_mapping(path, method, scopes):
    assert operation_scopes(path, method) == scopes


@pytest.mark.django_db
def test_login_account_identity_independent_of_ip_and_case(settings):
    configure(settings, login_account=1)
    client = Client()
    payload = {"username": "synthetic-missing", "password": "synthetic-wrong"}
    first = client.post("/api/v1/auth/login/", payload, content_type="application/json")
    assert first.status_code == 401
    response = client.post(
        "/api/v1/auth/login/",
        {**payload, "username": "SYNTHETIC-MISSING"},
        content_type="application/json",
        REMOTE_ADDR="192.0.2.3",
    )
    assert response.status_code == 429
    assert 1 <= int(response["Retry-After"]) <= 60


@pytest.mark.django_db
def test_shared_office_logins_and_independent_ip_protection(settings):
    configure(settings, login_ip=3)
    client = Client()
    for index in range(3):
        response = client.post(
            "/api/v1/auth/login/",
            {
                "username": f"synthetic-{index}",
                "password": "synthetic-wrong",
            },
            content_type="application/json",
        )
        assert response.status_code == 401
    response = client.post(
        "/api/v1/auth/login/",
        {
            "username": "synthetic-fourth",
            "password": "synthetic-wrong",
        },
        content_type="application/json",
    )
    assert response.status_code == 429


@pytest.mark.django_db
def test_authenticated_general_limits_are_per_user(settings, django_user_model):
    configure(settings, authenticated=1)
    for index in range(2):
        user = django_user_model.objects.create_user(username=f"synthetic-{index}")
        client = Client()
        client.force_login(user)
        assert client.get("/api/v1/session/").status_code == 200
        assert client.get("/api/v1/session/").status_code == 429


@pytest.mark.django_db
def test_report_limit_does_not_apply_to_retrieval(settings, django_user_model):
    configure(settings, report=1)
    user = django_user_model.objects.create_superuser(username="synthetic-admin")
    client = Client()
    client.force_login(user)
    assert client.get("/api/v1/overview/").status_code == 200
    assert client.get("/api/v1/overview/").status_code == 429
    assert client.get("/api/v1/residents/").status_code == 200


@pytest.mark.django_db
def test_login_cache_failure_does_not_authenticate(settings, monkeypatch):
    monkeypatch.setattr("accounts.views.consume", Mock(side_effect=LimiterUnavailable))
    response = Client().post(
        "/api/v1/auth/login/",
        {
            "username": "synthetic",
            "password": "synthetic",
        },
        content_type="application/json",
    )
    assert response.status_code == 503


@pytest.mark.parametrize("username", ["synthetic\x00staff", "\ud800"])
def test_malformed_unicode_login_rejected_without_authentication(username):
    response = Client().post(
        "/api/v1/auth/login/",
        {
            "username": username,
            "password": "synthetic",
        },
        content_type="application/json",
    )
    assert response.status_code == 400


@pytest.mark.django_db
def test_unknown_wrong_password_and_inactive_login_failures_match(django_user_model):
    django_user_model.objects.create_user(username="synthetic-active", password="correct")
    django_user_model.objects.create_user(
        username="synthetic-inactive",
        password="correct",
        is_active=False,
    )
    responses = [
        Client().post(
            "/api/v1/auth/login/",
            {
                "username": username,
                "password": "wrong",
            },
            content_type="application/json",
        )
        for username in (
            "synthetic-active",
            "synthetic-inactive",
            "synthetic-unknown",
        )
    ]
    assert all(response.status_code == 401 for response in responses)
    assert all(response.json() == {"detail": "Invalid credentials."} for response in responses)
