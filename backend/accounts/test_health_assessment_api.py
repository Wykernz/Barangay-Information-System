
from datetime import date, timedelta
from unittest.mock import patch
from uuid import uuid4

import pytest
from django.contrib.auth.models import Group
from django.utils import timezone
from rest_framework.test import APIClient

from audit.models import AuditEvent
from profiling.models import FormDefinition, Resident

from .models import HealthAssessment


pytestmark = pytest.mark.django_db

ASSESSMENTS_URL = "/api/v1/health/assessments/"
CREATE_ACTION = "health.assessment.create"

NOTE_FIELDS = (
    "pregnancy_notes",
    "family_planning_notes",
    "tb_screening_notes",
    "other_health_notes",
)


@pytest.fixture
def actor(django_user_model):
    user = django_user_model.objects.create_user(
        username="synthetic-health-assessment-worker",
    )

    group, _ = Group.objects.get_or_create(
        name="Health Workers",
    )

    user.groups.add(group)

    return user


@pytest.fixture
def client(actor):
    api_client = APIClient()
    api_client.force_authenticate(user=actor)
    return api_client


@pytest.fixture
def resident(actor):
    definition = FormDefinition.objects.create(
        module=FormDefinition.Module.RESIDENTS,
        name="Synthetic Health Assessment Form",
        version=1,
        status=FormDefinition.Status.ACTIVE,
        created_by=actor,
    )

    return Resident.objects.create(
        given_name="Synthetic",
        family_name="Health Test",
        birth_date=date(2000, 6, 15),
        form_definition=definition,
        created_by=actor,
    )


@pytest.fixture
def assessment_payload(resident):
    return {
        "person": str(resident.pk),
        "assessment_date": timezone.localdate().isoformat(),
        "pregnancy_notes": "Synthetic pregnancy note.",
        "family_planning_notes": "Synthetic family planning note.",
        "tb_screening_notes": "Synthetic screening note.",
        "other_health_notes": "Synthetic general note.",
    }


@pytest.fixture
def existing_assessment(actor, resident):
    return HealthAssessment.objects.create(
        person=resident,
        assessment_date=timezone.localdate(),
        pregnancy_notes="Original synthetic note.",
        created_by=actor,
    )


def creation_audits():
    return AuditEvent.objects.filter(
        action=CREATE_ACTION,
    )


def record_counts():
    return (
        HealthAssessment.objects.count(),
        creation_audits().count(),
    )


def assert_rejected_creation(client, payload, field):
    before = record_counts()

    response = client.post(
        ASSESSMENTS_URL,
        payload,
        format="json",
    )

    assert response.status_code == 400, response.data
    assert field in response.data
    assert record_counts() == before


def test_valid_assessment_is_persisted(
    client,
    actor,
    resident,
    assessment_payload,
):
    before = record_counts()

    response = client.post(
        ASSESSMENTS_URL,
        assessment_payload,
        format="json",
    )

    assert response.status_code == 201, response.data

    assessment = HealthAssessment.objects.get(
        pk=response.data["id"],
    )

    assert assessment.person_id == resident.pk
    assert assessment.created_by_id == actor.pk
    assert assessment.assessment_date == timezone.localdate()

    for field in NOTE_FIELDS:
        assert getattr(assessment, field) == assessment_payload[field]

    assert record_counts() == (
        before[0] + 1,
        before[1] + 1,
    )


@pytest.mark.parametrize(
    "field",
    [
        "person",
        "assessment_date",
    ],
)
def test_required_assessment_fields(
    client,
    assessment_payload,
    field,
):
    payload = dict(assessment_payload)
    payload.pop(field)

    assert_rejected_creation(client, payload, field)


@pytest.mark.parametrize(
    "field",
    [
        "person",
        "assessment_date",
    ],
)
def test_required_assessment_fields_reject_null(
    client,
    assessment_payload,
    field,
):
    payload = {
        **assessment_payload,
        field: None,
    }

    assert_rejected_creation(client, payload, field)


def test_nonexistent_resident_is_rejected(
    client,
    assessment_payload,
):
    payload = {
        **assessment_payload,
        "person": str(uuid4()),
    }

    assert_rejected_creation(client, payload, "person")


def test_malformed_resident_identifier_is_rejected(
    client,
    assessment_payload,
):
    payload = {
        **assessment_payload,
        "person": "invalid-resident-id",
    }

    assert_rejected_creation(client, payload, "person")


@pytest.mark.parametrize(
    "invalid_date",
    [
        "not-a-date",
        "2026-02-30",
        "2026-13-01",
        "",
    ],
)
def test_invalid_assessment_dates_are_rejected(
    client,
    assessment_payload,
    invalid_date,
):
    payload = {
        **assessment_payload,
        "assessment_date": invalid_date,
    }

    assert_rejected_creation(
        client,
        payload,
        "assessment_date",
    )


def test_future_assessment_date_is_rejected(
    client,
    assessment_payload,
):
    future_date = timezone.localdate() + timedelta(days=1)

    payload = {
        **assessment_payload,
        "assessment_date": future_date.isoformat(),
    }

    assert_rejected_creation(
        client,
        payload,
        "assessment_date",
    )


def test_historical_assessment_date_is_accepted(
    client,
    assessment_payload,
):
    historical_date = timezone.localdate() - timedelta(days=30)

    payload = {
        **assessment_payload,
        "assessment_date": historical_date.isoformat(),
    }

    response = client.post(
        ASSESSMENTS_URL,
        payload,
        format="json",
    )

    assert response.status_code == 201, response.data

    assessment = HealthAssessment.objects.get(
        pk=response.data["id"],
    )

    assert assessment.assessment_date == historical_date


@pytest.mark.parametrize("field", NOTE_FIELDS)
def test_health_notes_reject_more_than_2000_characters(
    client,
    assessment_payload,
    field,
):
    payload = {
        **assessment_payload,
        field: "X" * 2001,
    }

    assert_rejected_creation(client, payload, field)


@pytest.mark.parametrize("field", NOTE_FIELDS)
def test_health_notes_accept_exactly_2000_characters(
    client,
    assessment_payload,
    field,
):
    payload = {
        **assessment_payload,
        field: "X" * 2000,
    }

    response = client.post(
        ASSESSMENTS_URL,
        payload,
        format="json",
    )

    assert response.status_code == 201, response.data

    assessment = HealthAssessment.objects.get(
        pk=response.data["id"],
    )

    assert len(getattr(assessment, field)) == 2000


def test_client_cannot_override_assessment_creator(
    client,
    actor,
    assessment_payload,
    django_user_model,
):
    another_user = django_user_model.objects.create_user(
        username="synthetic-unrelated-user",
    )

    payload = {
        **assessment_payload,
        "created_by": another_user.pk,
    }

    response = client.post(
        ASSESSMENTS_URL,
        payload,
        format="json",
    )

    assert response.status_code == 201, response.data

    assessment = HealthAssessment.objects.get(
        pk=response.data["id"],
    )

    assert assessment.created_by_id == actor.pk
    assert assessment.created_by_id != another_user.pk


def test_creation_audit_contains_identifiers_not_medical_notes(
    client,
    actor,
    assessment_payload,
):
    response = client.post(
        ASSESSMENTS_URL,
        assessment_payload,
        format="json",
    )

    assert response.status_code == 201, response.data

    assessment = HealthAssessment.objects.get(
        pk=response.data["id"],
    )

    event = creation_audits().get(
        target_id=assessment.pk,
    )

    assert event.actor_id == actor.pk
    assert event.target_type == "accounts.healthassessment"
    assert event.target_id == assessment.pk
    assert event.metadata == {}


@pytest.mark.parametrize(
    "superuser",
    [False, True],
)
def test_unauthorized_user_cannot_create_assessment(
    django_user_model,
    assessment_payload,
    superuser,
):
    user = django_user_model.objects.create_user(
        username="synthetic-unauthorized-assessment-user",
        is_superuser=superuser,
        is_staff=superuser,
    )

    api_client = APIClient()
    api_client.force_authenticate(user=user)

    before = record_counts()

    response = api_client.post(
        ASSESSMENTS_URL,
        assessment_payload,
        format="json",
    )

    assert response.status_code == 403
    assert record_counts() == before


def test_anonymous_user_cannot_create_assessment(
    assessment_payload,
):
    api_client = APIClient()
    before = record_counts()

    response = api_client.post(
        ASSESSMENTS_URL,
        assessment_payload,
        format="json",
    )

    assert response.status_code == 403
    assert record_counts() == before


def test_authorized_worker_can_retrieve_assessment(
    client,
    existing_assessment,
):
    response = client.get(
        f"{ASSESSMENTS_URL}{existing_assessment.pk}/",
    )

    assert response.status_code == 200, response.data
    assert str(response.data["id"]) == str(existing_assessment.pk)

    assert response.data["pregnancy_notes"] == (
        "Original synthetic note."
    )


@pytest.mark.parametrize(
    "method",
    ["patch", "put", "delete"],
)
def test_assessment_history_cannot_be_modified_or_deleted(
    client,
    existing_assessment,
    method,
):
    before = record_counts()

    url = f"{ASSESSMENTS_URL}{existing_assessment.pk}/"

    request_method = getattr(client, method)

    if method == "delete":
        response = request_method(url)
    else:
        response = request_method(
            url,
            {
                "pregnancy_notes": "Unauthorized replacement.",
            },
            format="json",
        )

    assert response.status_code == 405

    existing_assessment.refresh_from_db()

    assert existing_assessment.pregnancy_notes == (
        "Original synthetic note."
    )

    assert record_counts() == before


def test_assessment_creation_rolls_back_when_audit_fails(
    client,
    assessment_payload,
):
    before = record_counts()

    with patch(
        "accounts.health_records.record_event",
        side_effect=RuntimeError("Synthetic audit failure"),
    ):
        with pytest.raises(
            RuntimeError,
            match="Synthetic audit failure",
        ):
            client.post(
                ASSESSMENTS_URL,
                assessment_payload,
                format="json",
            )

    assert record_counts() == before
