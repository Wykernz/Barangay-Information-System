from datetime import timedelta

import pytest
from django.contrib.auth.models import Group
from django.utils import timezone
from rest_framework.test import APIClient

from audit.models import AuditEvent
from households.models import Household
from profiling.models import FormDefinition, FormField
from surveys.models import HouseholdSurveyObservation

pytestmark = pytest.mark.django_db

SURVEYS_URL = "/api/v1/survey-observations/"


@pytest.fixture
def admin_user(django_user_model):
    return django_user_model.objects.create_superuser(
        username="synthetic-survey-admin",
        password="LongSyntheticTestPassword123",
    )


@pytest.fixture
def client(admin_user):
    api_client = APIClient()
    api_client.force_authenticate(user=admin_user)
    return api_client


@pytest.fixture
def household(admin_user):
    return Household.objects.create(label="Synthetic Survey HH", created_by=admin_user)


def test_record_and_verify_dated_observation_preserves_answers(client, admin_user, household):
    today = timezone.localdate().isoformat()
    created = client.post(
        SURVEYS_URL,
        {
            "household": str(household.pk),
            "observed_on": today,
            "source_method": "FIELD_VISIT",
            "water_source": "LEVEL_III",
            "sanitation_type": "FLUSH_SEPTIC",
            "electricity_access": "GRID",
            "waste_management": "COLLECTED",
            "notes": "Synthetic sensitive field observation.",
        },
        format="json",
    )
    assert created.status_code == 201, created.data
    obs_id = created.data["id"]
    assert created.data["verification_status"] == "UNVERIFIED"
    assert created.data["reference"].startswith("SRV-")

    create_audit = AuditEvent.objects.get(action="surveys.observation.created", target_id=obs_id)
    assert "Synthetic sensitive" not in str(create_audit.metadata)

    verified = client.post(
        f"{SURVEYS_URL}{obs_id}/verify/",
        {"verification_status": "VERIFIED", "note": "Checked against field log."},
        format="json",
    )
    assert verified.status_code == 200, verified.data
    assert verified.data["verification_status"] == "VERIFIED"
    assert verified.data["verified_by_username"] == admin_user.username
    assert verified.data["water_source"] == "LEVEL_III"
    assert verified.data["notes"] == "Synthetic sensitive field observation."

    # Direct edit and hard delete blocked.
    assert client.patch(f"{SURVEYS_URL}{obs_id}/", {}).status_code == 405
    assert client.delete(f"{SURVEYS_URL}{obs_id}/").status_code == 405


def test_rejects_future_date_and_unvalidated_custom_responses(client, admin_user, household):
    tomorrow = (timezone.localdate() + timedelta(days=1)).isoformat()
    assert (
        client.post(
            SURVEYS_URL,
            {"household": str(household.pk), "observed_on": tomorrow},
            format="json",
        ).status_code
        == 400
    )

    # Custom responses without a form definition are rejected.
    assert (
        client.post(
            SURVEYS_URL,
            {
                "household": str(household.pk),
                "observed_on": timezone.localdate().isoformat(),
                "responses": {"arbitrary": "value"},
            },
            format="json",
        ).status_code
        == 400
    )

    # Validated against an active survey FormDefinition succeeds.
    form_def = FormDefinition.objects.create(
        module=FormDefinition.Module.SURVEYS,
        name="Synthetic Utility Form",
        version=1,
        status=FormDefinition.Status.ACTIVE,
        created_by=admin_user,
    )
    FormField.objects.create(
        definition=form_def,
        key="roof_type",
        label="Roof type",
        data_type=FormField.DataType.CHOICE,
        options=["Iron", "Nipa", "Concrete"],
        position=1,
    )
    ok = client.post(
        SURVEYS_URL,
        {
            "household": str(household.pk),
            "form_definition": str(form_def.pk),
            "observed_on": timezone.localdate().isoformat(),
            "responses": {"roof_type": "Iron"},
        },
        format="json",
    )
    assert ok.status_code == 201, ok.data
    assert HouseholdSurveyObservation.objects.get(pk=ok.data["id"]).responses == {
        "roof_type": "Iron"
    }


def test_survey_permissions_and_health_isolation(django_user_model):
    assert APIClient().get(SURVEYS_URL).status_code == 403

    health_user = django_user_model.objects.create_user(username="synthetic-survey-health")
    group, _ = Group.objects.get_or_create(name="Healthcare Administrators")
    health_user.groups.add(group)
    health_client = APIClient()
    health_client.force_authenticate(user=health_user)
    assert health_client.get(SURVEYS_URL).status_code == 403
