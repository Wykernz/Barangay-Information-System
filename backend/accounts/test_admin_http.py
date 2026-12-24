"""HTTP acceptance tests for managed account isolation."""

import pytest
from django.test import Client
from django.urls import include, path

from accounts.capabilities import Role
from accounts.models import AccountAuthorization
from config.urls import urlpatterns as application_patterns

# Test-only URL configuration. Does not enable administration
# in the running application.
urlpatterns = [
    path("api/v1/administration/", include("accounts.admin_urls")),
    *application_patterns,
]

pytestmark = pytest.mark.django_db

SESSION = "/api/v1/session/"
LOGIN = "/api/v1/auth/login/"
LOGOUT = "/api/v1/auth/logout/"
OVERVIEW = "/api/v1/administration/overview/"
ACCOUNTS = "/api/v1/administration/accounts/"


@pytest.fixture(autouse=True)
def administrator_test_urls(settings):
    settings.ROOT_URLCONF = __name__


@pytest.fixture
def managed_account(django_user_model):
    def create(role=Role.SYSTEM_ADMIN):
        user = django_user_model.objects.create_user(
            username=f"synthetic-http-{role.value}",
            password="Synthetic-HTTP-password-2026!",
        )
        state = AccountAuthorization.objects.create(
            account=user,
            role=role,
        )
        return user, state

    return create


def login_account(user):
    from uuid import uuid4

    from django.conf import settings

    options = {}

    if settings.RATE_LIMITS["BACKEND"] == "redis":
        value = uuid4().hex
        options["REMOTE_ADDR"] = "2001:db8:" + ":".join(
            value[index : index + 4]
            for index in range(0, 24, 4)
        )

    client = Client(enforce_csrf_checks=True, **options)

    csrf_response = client.get("/api/v1/auth/csrf/")

    assert csrf_response.status_code == 200, (
        f"Synthetic CSRF admission failed: {csrf_response.status_code}"
    )

    assert "csrftoken" in client.cookies
    response = client.post(
        LOGIN,
        data={
            "username": user.username,
            "password": "Synthetic-HTTP-password-2026!",
        },
        content_type="application/json",
        HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value,
    )
    assert response.status_code == 200
    return client


def test_managed_session_returns_role_and_revision(managed_account):
    user, state = managed_account()
    client = login_account(user)

    response = client.get(SESSION)

    assert response.status_code == 200
    assert response.json() == {
        "password_change_required": False,
        "username": user.username,
        "display_name": user.username,
        "health_only": False,
        "managed": True,
        "role": Role.SYSTEM_ADMIN.value,
        "authorization_revision": str(state.revision),
    }


def test_administrator_without_mfa_cannot_read_overview(managed_account):
    user, _ = managed_account()
    client = login_account(user)

    assert client.get(OVERVIEW).status_code == 403
    assert client.get(ACCOUNTS).status_code == 403


def test_administrator_without_mfa_cannot_create_account(managed_account):
    user, _ = managed_account()
    client = login_account(user)

    response = client.post(
        ACCOUNTS,
        data={
            "username": "synthetic-forbidden-account",
            "display_name": "Forbidden Account",
            "role": Role.BARANGAY_STAFF.value,
        },
        content_type="application/json",
        HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value,
    )

    assert response.status_code == 403
    assert (
        not type(user)
        .objects.filter(
            username="synthetic-forbidden-account",
        )
        .exists()
    )


def test_anonymous_administrator_access_denied():
    client = Client()

    assert client.get(OVERVIEW).status_code == 403
    assert client.get(ACCOUNTS).status_code == 403


def test_legacy_superuser_cannot_access_administration(django_user_model):
    user = django_user_model.objects.create_user(
        username="synthetic-legacy-superuser",
        is_superuser=True,
        is_staff=True,
    )

    client = Client()
    client.force_login(user)

    assert client.get(OVERVIEW).status_code == 403
    assert client.get(ACCOUNTS).status_code == 403


def test_managed_staff_cannot_access_administration(managed_account):
    user, _ = managed_account(Role.BARANGAY_STAFF)
    client = login_account(user)

    assert client.get(OVERVIEW).status_code == 403
    assert client.get(ACCOUNTS).status_code == 403


def test_revision_change_invalidates_http_session(managed_account):
    user, state = managed_account()
    client = login_account(user)

    assert client.get(SESSION).status_code == 200

    state.revision += 1
    state.save(update_fields=["revision"])

    response = client.get(SESSION)

    assert response.status_code == 401
    assert "no-store" in response["Cache-Control"]
    assert client.get(SESSION).status_code == 403


def test_system_administrator_cannot_access_operational_records(managed_account):
    user, _ = managed_account()
    client = login_account(user)

    for endpoint in (
        "/api/v1/residents/",
        "/api/v1/households/",
        "/api/v1/housing-units/",
        "/api/v1/health/assessments/",
        "/api/v1/audit/events/",
    ):
        assert client.get(endpoint).status_code == 403
