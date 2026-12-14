from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.utils import timezone
from rest_framework.test import APIClient

from audit.models import AuditEvent

from .models import Household, HouseholdOccupancy, HousingUnit
from .services import HouseholdWorkflowError, move_household

pytestmark = pytest.mark.django_db


@pytest.fixture
def actor():
    user_model = get_user_model()
    identifier = (
        "synthetic-lifecycle@example.test"
        if user_model.USERNAME_FIELD == "email"
        else "synthetic-lifecycle"
    )

    user = user_model.objects.create_user(
        **{user_model.USERNAME_FIELD: identifier},
        password=None,
    )

    permissions = Permission.objects.filter(
        content_type__app_label="households",
        codename__in=(
            "view_housingunit",
            "add_housingunit",
            "change_housingunit",
            "delete_housingunit",
        ),
    )

    user.user_permissions.add(*permissions)
    return user


@pytest.fixture
def client(actor):
    client = APIClient()
    client.force_authenticate(user=actor)
    return client


@pytest.fixture
def unit(actor):
    return HousingUnit.objects.create(
        label="Synthetic lifecycle housing unit",
        created_by=actor,
    )


@pytest.fixture
def household(actor):
    return Household.objects.create(
        label="Synthetic lifecycle household",
        created_by=actor,
    )


def unit_url(unit):
    return f"/api/v1/housing-units/{unit.pk}/"


def lifecycle_event(unit_id, operation):
    return AuditEvent.objects.filter(
        target_id=unit_id,
        target_type="households.housingunit",
        action=f"households.housingunit.{operation}",
    )


def test_delete_unused_housing_unit(client, unit, actor):
    unit_id = unit.pk

    response = client.delete(unit_url(unit))

    assert response.status_code == 204
    assert not HousingUnit.objects.filter(pk=unit_id).exists()
    assert lifecycle_event(unit_id, "delete").count() == 1
    assert lifecycle_event(unit_id, "delete").get().actor_id == actor.pk


def test_delete_requires_permission(client, unit, actor):
    actor.user_permissions.remove(
        Permission.objects.get(
            content_type__app_label="households",
            codename="delete_housingunit",
        )
    )

    response = client.delete(unit_url(unit))

    assert response.status_code == 403
    assert HousingUnit.objects.filter(pk=unit.pk).exists()
    assert not lifecycle_event(unit.pk, "delete").exists()


def test_delete_requires_view_permission(client, unit, actor):
    actor.user_permissions.remove(
        Permission.objects.get(
            content_type__app_label="households",
            codename="view_housingunit",
        )
    )

    response = client.delete(unit_url(unit))

    assert response.status_code == 403
    assert HousingUnit.objects.filter(pk=unit.pk).exists()


def test_delete_blocked_by_historical_occupancy(client, unit, household, actor):
    today = timezone.localdate()

    occupancy = HouseholdOccupancy.objects.create(
        household=household,
        housing_unit=unit,
        valid_from=today - timedelta(days=30),
        valid_to=today - timedelta(days=1),
        created_by=actor,
    )

    response = client.delete(unit_url(unit))

    assert response.status_code == 409
    assert HousingUnit.objects.filter(pk=unit.pk).exists()
    assert HouseholdOccupancy.objects.filter(pk=occupancy.pk).exists()
    assert not lifecycle_event(unit.pk, "delete").exists()


def test_archive_and_restore(client, unit, actor):
    response = client.post(unit_url(unit) + "archive/")

    assert response.status_code == 200

    unit.refresh_from_db()
    assert unit.is_active is False

    event = lifecycle_event(unit.pk, "archive").get()
    assert event.actor_id == actor.pk

    response = client.post(unit_url(unit) + "restore/")

    assert response.status_code == 200

    unit.refresh_from_db()
    assert unit.is_active is True

    event = lifecycle_event(unit.pk, "restore").get()
    assert event.actor_id == actor.pk


@pytest.mark.parametrize("start_offset", [0, 30])
def test_archive_blocks_current_and_future_occupancy(client, unit, household, actor, start_offset):
    HouseholdOccupancy.objects.create(
        household=household,
        housing_unit=unit,
        valid_from=timezone.localdate() + timedelta(days=start_offset),
        created_by=actor,
    )

    response = client.post(unit_url(unit) + "archive/")

    assert response.status_code == 409

    unit.refresh_from_db()
    assert unit.is_active is True
    assert not lifecycle_event(unit.pk, "archive").exists()


def test_archive_preserves_historical_occupancy(client, unit, household, actor):
    today = timezone.localdate()

    occupancy = HouseholdOccupancy.objects.create(
        household=household,
        housing_unit=unit,
        valid_from=today - timedelta(days=30),
        valid_to=today - timedelta(days=1),
        created_by=actor,
    )

    response = client.post(unit_url(unit) + "archive/")

    assert response.status_code == 200

    unit.refresh_from_db()
    assert unit.is_active is False
    assert HouseholdOccupancy.objects.filter(pk=occupancy.pk).exists()


@pytest.mark.parametrize("operation", ["archive", "restore"])
def test_lifecycle_requires_change_permission(client, unit, actor, operation):
    actor.user_permissions.remove(
        Permission.objects.get(
            content_type__app_label="households",
            codename="change_housingunit",
        )
    )

    response = client.post(unit_url(unit) + operation + "/")

    assert response.status_code == 403
    assert not lifecycle_event(unit.pk, operation).exists()


def test_patch_cannot_archive_housing_unit(client, unit):
    response = client.patch(
        unit_url(unit),
        {"is_active": False},
        format="json",
    )

    assert response.status_code == 400

    unit.refresh_from_db()
    assert unit.is_active is True


def test_patch_cannot_restore_housing_unit(client, unit):
    unit.is_active = False
    unit.save(update_fields=("is_active", "updated_at"))

    response = client.patch(
        unit_url(unit),
        {"is_active": True},
        format="json",
    )

    assert response.status_code == 400

    unit.refresh_from_db()
    assert unit.is_active is False


def test_normal_metadata_edit_still_works(client, unit):
    response = client.patch(
        unit_url(unit),
        {"label": "Synthetic corrected housing"},
        format="json",
    )

    assert response.status_code == 200

    unit.refresh_from_db()
    assert unit.label == "Synthetic corrected housing"


def test_repeated_archive_does_not_duplicate_audit(client, unit):
    assert client.post(unit_url(unit) + "archive/").status_code == 200
    assert client.post(unit_url(unit) + "archive/").status_code == 200

    assert lifecycle_event(unit.pk, "archive").count() == 1


def test_repeated_restore_does_not_duplicate_audit(client, unit):
    unit.is_active = False
    unit.save(update_fields=("is_active", "updated_at"))

    assert client.post(unit_url(unit) + "restore/").status_code == 200
    assert client.post(unit_url(unit) + "restore/").status_code == 200

    assert lifecycle_event(unit.pk, "restore").count() == 1


def test_move_rejects_stale_inactive_destination(unit, household, actor):
    stale_unit = HousingUnit.objects.get(pk=unit.pk)

    HousingUnit.objects.filter(pk=unit.pk).update(is_active=False)

    with pytest.raises(HouseholdWorkflowError):
        move_household(
            actor=actor,
            household=household,
            housing_unit=stale_unit,
            effective_date=timezone.localdate(),
        )

    assert not HouseholdOccupancy.objects.filter(housing_unit=unit).exists()


def test_deleted_property_cannot_be_retrieved(client, unit):
    url = unit_url(unit)

    assert client.delete(url).status_code == 204
    assert client.get(url).status_code == 404
