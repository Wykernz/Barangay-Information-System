import pytest
from django.contrib.auth.models import Group
from rest_framework.test import APIClient

from .access import health_only

pytestmark = pytest.mark.django_db


HEALTH_ENDPOINTS = (
    "/api/v1/health/workspace/",
    "/api/v1/health/assessments/",
    "/api/v1/health/subjects/?q=test",
)


def create_test_user(
    django_user_model,
    *,
    groups=(),
    active=True,
    superuser=False,
):
    user = django_user_model.objects.create_user(
        username="synthetic-health-access-user",
        is_active=active,
        is_superuser=superuser,
        is_staff=superuser,
    )

    for name in groups:
        group, _ = Group.objects.get_or_create(name=name)
        user.groups.add(group)

    return user


@pytest.mark.parametrize(
    "group",
    [
        "Health Administrators",
        "Health Workers",
        "Healthcare Administrators",
    ],
)
@pytest.mark.parametrize("endpoint", HEALTH_ENDPOINTS)
def test_active_explicit_health_members_are_allowed(
    django_user_model,
    group,
    endpoint,
):
    user = create_test_user(
        django_user_model,
        groups=(group,),
    )

    client = APIClient()
    client.force_authenticate(user=user)

    response = client.get(endpoint)

    assert response.status_code == 200, response.data


@pytest.mark.parametrize(
    "group",
    [
        "Health Administrators",
        "Health Workers",
        "Healthcare Administrators",
    ],
)
@pytest.mark.parametrize("endpoint", HEALTH_ENDPOINTS)
def test_inactive_health_members_are_denied(
    django_user_model,
    group,
    endpoint,
):
    user = create_test_user(
        django_user_model,
        groups=(group,),
        active=False,
    )

    client = APIClient()
    client.force_authenticate(user=user)

    response = client.get(endpoint)

    assert response.status_code == 403


@pytest.mark.parametrize("superuser", [False, True])
@pytest.mark.parametrize("endpoint", HEALTH_ENDPOINTS)
def test_generic_administration_does_not_grant_health_access(
    django_user_model,
    superuser,
    endpoint,
):
    user = create_test_user(
        django_user_model,
        groups=("Barangay Administrators",),
        superuser=superuser,
    )

    client = APIClient()
    client.force_authenticate(user=user)

    response = client.get(endpoint)

    assert response.status_code == 403


@pytest.mark.parametrize("endpoint", HEALTH_ENDPOINTS)
def test_inactive_superuser_with_health_group_is_denied(
    django_user_model,
    endpoint,
):
    user = create_test_user(
        django_user_model,
        groups=("Health Administrators",),
        active=False,
        superuser=True,
    )

    client = APIClient()
    client.force_authenticate(user=user)

    response = client.get(endpoint)

    assert response.status_code == 403


@pytest.mark.parametrize("endpoint", HEALTH_ENDPOINTS)
def test_health_group_removal_revokes_access(
    django_user_model,
    endpoint,
):
    user = create_test_user(
        django_user_model,
        groups=("Health Administrators",),
    )

    client = APIClient()
    client.force_authenticate(user=user)

    assert client.get(endpoint).status_code == 200

    user.groups.clear()

    assert client.get(endpoint).status_code == 403


@pytest.mark.parametrize("endpoint", HEALTH_ENDPOINTS)
def test_account_deactivation_revokes_health_access(
    django_user_model,
    endpoint,
):
    user = create_test_user(
        django_user_model,
        groups=("Health Administrators",),
    )

    client = APIClient()
    client.force_authenticate(user=user)

    assert client.get(endpoint).status_code == 200

    user.is_active = False
    user.save(update_fields=("is_active",))

    assert client.get(endpoint).status_code == 403


@pytest.mark.parametrize("endpoint", HEALTH_ENDPOINTS)
def test_anonymous_users_cannot_access_health_records(endpoint):
    client = APIClient()

    response = client.get(endpoint)

    assert response.status_code == 403


def test_inactive_healthcare_account_retains_section_restriction(
    django_user_model,
):
    user = create_test_user(
        django_user_model,
        groups=("Healthcare Administrators",),
        active=False,
    )

    assert health_only(user) is True


def test_inactive_health_worker_cannot_create_assessment(
    django_user_model,
):
    user = create_test_user(
        django_user_model,
        groups=("Health Workers",),
        active=False,
    )

    client = APIClient()
    client.force_authenticate(user=user)

    response = client.post(
        "/api/v1/health/assessments/",
        {},
        format="json",
    )

    assert response.status_code == 403
