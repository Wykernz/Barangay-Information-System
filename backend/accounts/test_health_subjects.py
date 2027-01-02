from datetime import date

import pytest
from django.contrib.auth.models import Group
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import HealthAssessment
from profiling.models import FormDefinition, Resident

pytestmark = pytest.mark.django_db

SUBJECTS_URL = "/api/v1/health/subjects/"
ASSESSMENTS_URL = "/api/v1/health/assessments/"
EXPECTED_SUBJECT_FIELDS = {
    "id",
    "reference",
    "given_name",
    "middle_name",
    "family_name",
    "suffix",
    "birth_date",
    "sex",
}


def _make_health_client(django_user_model, username: str, group_name: str):
    user = django_user_model.objects.create_user(username=username)
    group, _ = Group.objects.get_or_create(name=group_name)
    user.groups.add(group)
    client = APIClient()
    client.force_authenticate(user=user)
    return user, client


@pytest.fixture
def form_def(django_user_model):
    creator = django_user_model.objects.create_user(username="synthetic-health-def-owner")
    return FormDefinition.objects.create(
        module=FormDefinition.Module.RESIDENTS,
        name="Synthetic Health Subject Form",
        version=1,
        status=FormDefinition.Status.ACTIVE,
        created_by=creator,
    )


@pytest.mark.parametrize(
    "group_name",
    ["Health Workers", "Healthcare Administrators", "Health Administrators"],
)
def test_subject_lookup_returns_only_minimized_fields(django_user_model, form_def, group_name):
    _, client = _make_health_client(
        django_user_model, f"synthetic-{group_name.lower().replace(' ', '-')}", group_name
    )
    resident = Resident.objects.create(
        given_name="Maria",
        middle_name="Santos",
        family_name="Reyes",
        suffix="Jr.",
        birth_date=date(1995, 4, 12),
        sex="Female",
        contact_number="09170000000",
        email="private@example.invalid",
        nationality="Filipino",
        place_of_birth="Synthetic City",
        civil_status="Single",
        form_definition=form_def,
    )

    response = client.get(SUBJECTS_URL, {"q": "Maria Reyes"})
    assert response.status_code == 200, response.data
    assert response.data["truncated"] is False
    assert len(response.data["results"]) == 1

    item = response.data["results"][0]
    assert set(item.keys()) == EXPECTED_SUBJECT_FIELDS
    assert item["id"] == str(resident.pk)
    assert item["reference"] == resident.reference
    for forbidden in ("contact_number", "email", "nationality", "place_of_birth", "civil_status"):
        assert forbidden not in item


@pytest.mark.parametrize("group_name", ["Health Workers", "Healthcare Administrators"])
def test_health_only_users_can_lookup_subjects_but_not_residents_api(
    django_user_model, form_def, group_name
):
    _, client = _make_health_client(
        django_user_model, f"synthetic-iso-{group_name.lower().replace(' ', '-')}", group_name
    )
    Resident.objects.create(
        given_name="Juan",
        family_name="Dela Cruz",
        birth_date=date(1990, 1, 1),
        form_definition=form_def,
    )

    assert client.get(SUBJECTS_URL, {"q": "Juan"}).status_code == 200
    assert client.get("/api/v1/residents/").status_code == 403


@pytest.mark.parametrize("bad_query", ["", " ", "a", "x" * 101])
def test_subject_lookup_rejects_short_or_oversized_queries(django_user_model, bad_query):
    _, client = _make_health_client(django_user_model, "synthetic-q-worker", "Health Workers")
    response = client.get(SUBJECTS_URL, {"q": bad_query})
    assert response.status_code == 400


def test_subject_lookup_excludes_archived_and_inactive_and_matches_reference(
    django_user_model, form_def
):
    _, client = _make_health_client(django_user_model, "synthetic-filter-worker", "Health Workers")
    active = Resident.objects.create(
        given_name="Elena",
        family_name="Lookup",
        birth_date=date(1988, 5, 20),
        form_definition=form_def,
    )
    Resident.objects.create(
        given_name="Elena",
        family_name="Archived",
        birth_date=date(1988, 5, 20),
        is_archived=True,
        form_definition=form_def,
    )
    Resident.objects.create(
        given_name="Elena",
        family_name="Inactive",
        birth_date=date(1988, 5, 20),
        is_active=False,
        form_definition=form_def,
    )

    by_name = client.get(SUBJECTS_URL, {"q": "Elena"})
    assert by_name.status_code == 200
    assert [row["id"] for row in by_name.data["results"]] == [str(active.pk)]

    by_ref = client.get(SUBJECTS_URL, {"q": active.reference})
    assert by_ref.status_code == 200
    assert [row["id"] for row in by_ref.data["results"]] == [str(active.pk)]


def test_subject_lookup_truncates_at_fifteen_results(django_user_model, form_def):
    _, client = _make_health_client(django_user_model, "synthetic-cap-worker", "Health Workers")
    for idx in range(16):
        Resident.objects.create(
            given_name=f"Captest{idx:02d}",
            family_name="TruncatedGroup",
            birth_date=date(1992, 3, 10),
            form_definition=form_def,
        )

    response = client.get(SUBJECTS_URL, {"q": "TruncatedGroup"})
    assert response.status_code == 200
    assert len(response.data["results"]) == 15
    assert response.data["truncated"] is True


def test_assessment_read_includes_subject_and_creator_labels(django_user_model, form_def):
    user, client = _make_health_client(
        django_user_model, "synthetic-label-worker", "Health Workers"
    )
    resident = Resident.objects.create(
        given_name="Clara",
        middle_name="M.",
        family_name="Bautista",
        birth_date=date(1985, 7, 4),
        form_definition=form_def,
    )
    assessment = HealthAssessment.objects.create(
        person=resident,
        assessment_date=timezone.localdate(),
        other_health_notes="Synthetic label note.",
        created_by=user,
    )

    response = client.get(f"{ASSESSMENTS_URL}{assessment.pk}/")
    assert response.status_code == 200
    assert response.data["person_reference"] == resident.reference
    assert response.data["person_name"] == "Clara M. Bautista"
    assert response.data["created_by_username"] == user.username
    assert client.patch(f"{ASSESSMENTS_URL}{assessment.pk}/", {}).status_code == 405
