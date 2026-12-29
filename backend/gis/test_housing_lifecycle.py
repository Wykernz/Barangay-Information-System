import pytest
from django.contrib.auth import get_user_model
from django.contrib.gis.geos import Point
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient

from audit.models import AuditEvent
from households.models import HousingUnit

from .models import HousingLocation
from .services import record_housing_location

pytestmark = pytest.mark.django_db


@pytest.fixture
def actor():
    user_model = get_user_model()

    identifier = (
        "synthetic-gis-lifecycle@example.test"
        if user_model.USERNAME_FIELD == "email"
        else "synthetic-gis-lifecycle"
    )

    return user_model.objects.create_superuser(
        **{user_model.USERNAME_FIELD: identifier},
        password=None,
    )


@pytest.fixture
def client(actor):
    client = APIClient()
    client.force_authenticate(user=actor)
    return client


@pytest.fixture
def unit(actor):
    return HousingUnit.objects.create(
        label="Synthetic GIS lifecycle property",
        created_by=actor,
    )


def unit_url(unit):
    return f"/api/v1/housing-units/{unit.pk}/"


def capture(unit, actor, expected_location=None):
    return record_housing_location(
        housing_unit=unit,
        expected_location=expected_location,
        created_by=actor,
        point=Point(124.0, 12.0, srid=4326),
        source="Synthetic acceptance test",
        collection_method="Manual test",
        source_crs="EPSG:4326",
    )


def test_delete_blocked_by_geographic_history(client, unit, actor):
    location = capture(unit, actor)

    response = client.delete(unit_url(unit))

    assert response.status_code == 409
    assert HousingUnit.objects.filter(pk=unit.pk).exists()
    assert HousingLocation.objects.filter(pk=location.pk).exists()

    assert not AuditEvent.objects.filter(
        target_id=unit.pk,
        action="households.housingunit.delete",
    ).exists()


def test_archive_preserves_location_revisions(client, unit, actor):
    first = capture(unit, actor)
    second = capture(unit, actor, first.pk)

    response = client.post(unit_url(unit) + "archive/")

    assert response.status_code == 200

    unit.refresh_from_db()
    first.refresh_from_db()

    assert unit.is_active is False
    assert first.superseded_by_id == second.pk

    assert HousingLocation.objects.filter(housing_unit=unit).count() == 2


def test_archived_unit_rejects_new_location(client, unit, actor):
    assert client.post(unit_url(unit) + "archive/").status_code == 200

    with pytest.raises(ValidationError):
        capture(unit, actor)

    assert not HousingLocation.objects.filter(housing_unit=unit).exists()


def test_archived_unit_rejects_location_correction(client, unit, actor):
    location = capture(unit, actor)

    assert client.post(unit_url(unit) + "archive/").status_code == 200

    with pytest.raises(ValidationError):
        capture(unit, actor, location.pk)

    assert HousingLocation.objects.filter(housing_unit=unit).count() == 1


def test_restored_unit_preserves_existing_location(client, unit, actor):
    location = capture(unit, actor)

    assert client.post(unit_url(unit) + "archive/").status_code == 200

    assert client.post(unit_url(unit) + "restore/").status_code == 200

    unit.refresh_from_db()

    assert unit.is_active is True

    assert (
        HousingLocation.objects.filter(
            housing_unit=unit,
            superseded_by__isnull=True,
        )
        .get()
        .pk
        == location.pk
    )


def test_archived_mapped_unit_cannot_be_deleted(client, unit, actor):
    location = capture(unit, actor)

    assert client.post(unit_url(unit) + "archive/").status_code == 200

    assert client.delete(unit_url(unit)).status_code == 409

    assert HousingLocation.objects.filter(pk=location.pk).exists()

    assert HousingUnit.objects.filter(
        pk=unit.pk,
        is_active=False,
    ).exists()



def test_archived_unit_rejects_location_verification(client, unit, actor):
    from gis.services import verify_housing_location

    location = capture(unit, actor)
    before = (
        location.verification_status,
        location.verified_at,
        location.verified_by_id,
        location.updated_at,
    )

    assert client.post(unit_url(unit) + "archive/").status_code == 200

    with pytest.raises(ValidationError, match="Inactive housing units"):
        verify_housing_location(location=location, actor=actor)

    location.refresh_from_db()

    assert (
        location.verification_status,
        location.verified_at,
        location.verified_by_id,
        location.updated_at,
    ) == before


def test_archived_unit_rejects_verification_api(client, unit, actor):
    location = capture(unit, actor)

    before = (
        location.verification_status,
        location.verified_at,
        location.verified_by_id,
        location.updated_at,
    )

    assert client.post(unit_url(unit) + "archive/").status_code == 200

    response = client.post(
        f"/api/v1/housing-locations/{location.pk}/verify/",
        {},
        format="json",
    )

    assert response.status_code == 400, response.data

    location.refresh_from_db()

    assert (
        location.verification_status,
        location.verified_at,
        location.verified_by_id,
        location.updated_at,
    ) == before


def test_restored_unit_allows_location_verification(client, unit, actor):
    from gis.services import verify_housing_location

    location = capture(unit, actor)

    assert client.post(unit_url(unit) + "archive/").status_code == 200
    assert client.post(unit_url(unit) + "restore/").status_code == 200

    verified = verify_housing_location(
        location=location,
        actor=actor,
    )

    assert verified.pk == location.pk

    location.refresh_from_db()

    assert (
        location.verification_status
        == HousingLocation.VerificationStatus.VERIFIED
    )
    assert location.verified_by_id == actor.pk
    assert location.verified_at is not None
    assert HousingLocation.objects.filter(housing_unit=unit).count() == 1
