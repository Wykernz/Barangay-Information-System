
from datetime import date, timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from .models import FormDefinition, Resident
from .serializers import ResidentSerializer


RESIDENTS_URL = "/api/v1/residents/"


@pytest.fixture
def actor(django_user_model):
    return django_user_model.objects.create_superuser(
        username="birthdate-test-admin",
        email="birthdate-test@example.invalid",
        password="Synthetic-test-password-2026!",
    )


@pytest.fixture
def client(actor):
    api_client = APIClient()
    api_client.force_authenticate(user=actor)
    return api_client


@pytest.fixture
def resident_payload():
    return {
        "given_name": "Synthetic",
        "family_name": "Birthdate Test",
        "sex": "Not recorded",
        "civil_status": "Not recorded",
        "residency_classification": "Resident",
        "residency_status": "Not recorded",
        "record_status": "Not recorded",
    }


@pytest.fixture
def form_definition(actor):
    return FormDefinition.objects.create(
        module=FormDefinition.Module.RESIDENTS,
        name="Synthetic Birthdate Test Form",
        version=1,
        status=FormDefinition.Status.ACTIVE,
        created_by=actor,
    )


@pytest.mark.django_db
def test_registration_requires_birthdate(client, resident_payload):
    initial_count = Resident.objects.count()

    response = client.post(
        RESIDENTS_URL,
        resident_payload,
        format="json",
    )

    assert response.status_code == 400, response.data
    assert "birth_date" in response.data
    assert Resident.objects.count() == initial_count


@pytest.mark.django_db
def test_registration_rejects_null_birthdate(client, resident_payload):
    initial_count = Resident.objects.count()
    payload = {**resident_payload, "birth_date": None}

    response = client.post(
        RESIDENTS_URL,
        payload,
        format="json",
    )

    assert response.status_code == 400, response.data
    assert "birth_date" in response.data
    assert Resident.objects.count() == initial_count


@pytest.mark.django_db
def test_registration_rejects_future_birthdate(client, resident_payload):
    initial_count = Resident.objects.count()
    future_date = timezone.localdate() + timedelta(days=1)

    payload = {
        **resident_payload,
        "birth_date": future_date.isoformat(),
    }

    response = client.post(
        RESIDENTS_URL,
        payload,
        format="json",
    )

    assert response.status_code == 400, response.data
    assert "birth_date" in response.data
    assert Resident.objects.count() == initial_count


@pytest.mark.django_db
@pytest.mark.parametrize(
    "invalid_birthdate",
    ["not-a-date", "2026-02-30", "2026-13-01"],
)
def test_registration_rejects_invalid_birthdate(
    client,
    resident_payload,
    invalid_birthdate,
):
    initial_count = Resident.objects.count()

    payload = {
        **resident_payload,
        "birth_date": invalid_birthdate,
    }

    response = client.post(
        RESIDENTS_URL,
        payload,
        format="json",
    )

    assert response.status_code == 400, response.data
    assert "birth_date" in response.data
    assert Resident.objects.count() == initial_count


@pytest.mark.django_db
def test_registration_accepts_valid_birthdate(client, resident_payload):
    initial_count = Resident.objects.count()
    birthdate = date(2000, 6, 15)

    payload = {
        **resident_payload,
        "birth_date": birthdate.isoformat(),
    }

    response = client.post(
        RESIDENTS_URL,
        payload,
        format="json",
    )

    assert response.status_code == 201, response.data
    assert Resident.objects.count() == initial_count + 1

    resident = Resident.objects.get(pk=response.data["id"])

    assert resident.birth_date == birthdate
    assert response.data["age"] == resident.age_at()


@pytest.mark.django_db
def test_legacy_resident_with_unknown_birthdate_remains_editable(
    client,
    actor,
    form_definition,
):
    resident = Resident.objects.create(
        given_name="Legacy",
        family_name="Synthetic",
        birth_date=None,
        form_definition=form_definition,
        created_by=actor,
    )

    response = client.patch(
        f"{RESIDENTS_URL}{resident.pk}/",
        {"contact_number": "09000000000"},
        format="json",
    )

    assert response.status_code == 200, response.data

    resident.refresh_from_db()

    assert resident.birth_date is None
    assert resident.contact_number == "09000000000"
    assert response.data["age"] is None


@pytest.mark.django_db
def test_legacy_resident_can_receive_known_birthdate(
    client,
    actor,
    form_definition,
):
    resident = Resident.objects.create(
        given_name="Legacy",
        family_name="Synthetic",
        birth_date=None,
        form_definition=form_definition,
        created_by=actor,
    )

    birthdate = date(1995, 4, 10)

    response = client.patch(
        f"{RESIDENTS_URL}{resident.pk}/",
        {"birth_date": birthdate.isoformat()},
        format="json",
    )

    assert response.status_code == 200, response.data

    resident.refresh_from_db()

    assert resident.birth_date == birthdate
    assert response.data["age"] == resident.age_at()


@pytest.mark.django_db
def test_unrelated_update_preserves_existing_birthdate(
    client,
    actor,
    form_definition,
):
    birthdate = date(2000, 6, 15)

    resident = Resident.objects.create(
        given_name="Existing",
        family_name="Synthetic",
        birth_date=birthdate,
        form_definition=form_definition,
        created_by=actor,
    )

    response = client.patch(
        f"{RESIDENTS_URL}{resident.pk}/",
        {"middle_name": "Updated"},
        format="json",
    )

    assert response.status_code == 200, response.data

    resident.refresh_from_db()

    assert resident.birth_date == birthdate
    assert resident.middle_name == "Updated"


@pytest.mark.django_db
def test_update_rejects_future_birthdate(
    client,
    actor,
    form_definition,
):
    original_birthdate = date(2000, 6, 15)

    resident = Resident.objects.create(
        given_name="Existing",
        family_name="Synthetic",
        birth_date=original_birthdate,
        form_definition=form_definition,
        created_by=actor,
    )

    future_date = timezone.localdate() + timedelta(days=1)

    response = client.patch(
        f"{RESIDENTS_URL}{resident.pk}/",
        {"birth_date": future_date.isoformat()},
        format="json",
    )

    assert response.status_code == 400, response.data
    assert "birth_date" in response.data

    resident.refresh_from_db()

    assert resident.birth_date == original_birthdate


@pytest.mark.django_db
def test_serializer_direct_creation_requires_birthdate(resident_payload):
    serializer = ResidentSerializer(data=resident_payload)

    assert not serializer.is_valid()
    assert "birth_date" in serializer.errors


@pytest.mark.django_db
def test_serializer_direct_creation_accepts_valid_birthdate(
    resident_payload,
):
    serializer = ResidentSerializer(
        data={
            **resident_payload,
            "birth_date": "2000-06-15",
        }
    )

    assert serializer.is_valid(), serializer.errors
    assert serializer.validated_data["birth_date"] == date(2000, 6, 15)
