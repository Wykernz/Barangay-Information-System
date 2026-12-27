"""B01.1 synthetic PostgreSQL/API and legacy migration acceptance."""

import re
from pathlib import Path

import pytest
from django.contrib.auth.models import Permission
from django.contrib.gis.geos import Point
from django.db import IntegrityError, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from rest_framework.test import APIClient

from gis.models import HousingLocation
from gis.services import record_housing_location

from .models import BUILDING_USE_OPTIONS, Household, HouseholdOccupancy, HousingUnit

pytestmark = pytest.mark.django_db


@pytest.fixture
def actor(django_user_model):
    user = django_user_model.objects.create_user(username="synthetic-building-use")
    user.user_permissions.add(
        *Permission.objects.filter(
            content_type__app_label="households",
            codename__in=("view_housingunit", "add_housingunit", "change_housingunit"),
        )
    )
    return user


@pytest.fixture
def client(actor):
    client = APIClient()
    client.force_authenticate(actor)
    return client


def detail(unit):
    return f"/api/v1/housing-units/{unit.pk}/"


def test_vocabulary_matches_approved_frontend_options():
    source = (
        Path(__file__).resolve().parents[2] / "frontend/src/features/profiling/buildingUses.ts"
    ).read_text(encoding="utf-8")
    assert BUILDING_USE_OPTIONS == (
        "Not recorded",
        "Residential",
        "Commercial",
        "Mixed-Use",
        "Institutional",
        "Other",
    )
    assert ("Not recorded", *re.findall(r'value: "([^"]+)"', source)) == BUILDING_USE_OPTIONS


def test_default_and_legacy_client_omission(client):
    assert HousingUnit(label="Synthetic unsaved").building_use == "Not recorded"
    response = client.post(
        "/api/v1/housing-units/",
        {"label": "Synthetic legacy create", "property_type": "RENTAL_PROPERTY"},
        format="json",
    )
    assert response.status_code == 201
    unit = HousingUnit.objects.get(pk=response.data["id"])
    assert unit.building_use == "Not recorded"
    assert unit.property_type == "RENTAL_PROPERTY"


@pytest.mark.parametrize("value", BUILDING_USE_OPTIONS)
def test_create_retrieve_update_and_patch_omission(client, value):
    response = client.post(
        "/api/v1/housing-units/",
        {"label": "Synthetic classified", "building_use": value, "property_type": "OTHER"},
        format="json",
    )
    assert response.status_code == 201
    unit = HousingUnit.objects.get(pk=response.data["id"])
    reference = unit.reference
    assert client.get(detail(unit)).data["building_use"] == value
    assert client.patch(detail(unit), {"label": "Synthetic legacy edit"}).status_code == 200
    unit.refresh_from_db()
    assert unit.building_use == value
    assert unit.reference == reference
    assert unit.property_type == "OTHER"
    assert client.patch(detail(unit), {"building_use": "Not recorded"}).status_code == 200
    assert client.get(detail(unit)).data["building_use"] == "Not recorded"


@pytest.mark.parametrize("value", ["", "residential", "UNKNOWN", None])
def test_invalid_api_values_reject_create_and_update(client, value):
    unit = HousingUnit.objects.create(label="Synthetic valid", building_use="Commercial")
    for response in (
        client.post(
            "/api/v1/housing-units/", {"label": "Invalid", "building_use": value}, format="json"
        ),
        client.patch(detail(unit), {"building_use": value}, format="json"),
    ):
        assert response.status_code == 400
        assert "building_use" in response.data
    unit.refresh_from_db()
    assert unit.building_use == "Commercial"


@pytest.mark.parametrize("value", ["", "UNKNOWN", None])
def test_postgresql_rejects_invalid_direct_writes(value):
    assert connection.vendor == "postgresql", "PostgreSQL acceptance must not use SQLite"
    unit = HousingUnit.objects.create(label="Synthetic constraint")
    with pytest.raises(IntegrityError), transaction.atomic():
        HousingUnit.objects.filter(pk=unit.pk).update(building_use=value)
    unit.refresh_from_db()
    assert unit.building_use == "Not recorded"


@pytest.mark.parametrize("value", BUILDING_USE_OPTIONS)
def test_server_filter_is_exact_and_combines_with_existing_filters(client, value):
    selected = HousingUnit.objects.create(label="Synthetic match", building_use=value)
    HousingUnit.objects.create(label="Synthetic archived", building_use=value, is_active=False)
    for other in BUILDING_USE_OPTIONS:
        if other != value:
            HousingUnit.objects.create(label="Synthetic other", building_use=other)
    response = client.get(
        "/api/v1/housing-units/",
        {"building_use": value, "is_active": "true", "search": "Synthetic"},
    )
    assert response.status_code == 200
    assert response.data["count"] == 1
    assert [row["id"] for row in response.data["results"]] == [str(selected.pk)]
    assert client.get("/api/v1/housing-units/", {"building_use": "invalid"}).status_code == 400


@pytest.mark.parametrize("authenticated", [False, True])
def test_read_and_write_require_existing_server_permissions(django_user_model, authenticated):
    unit = HousingUnit.objects.create(label="Synthetic restricted")
    client = APIClient()
    if authenticated:
        client.force_authenticate(
            django_user_model.objects.create_user(username="synthetic-denied")
        )
    assert client.get("/api/v1/housing-units/", {"building_use": "Not recorded"}).status_code == 403
    assert client.get(detail(unit)).status_code == 403
    assert (
        client.post(
            "/api/v1/housing-units/", {"label": "Denied", "building_use": "Other"}
        ).status_code
        == 403
    )
    assert client.patch(detail(unit), {"building_use": "Other"}).status_code == 403
    unit.refresh_from_db()
    assert unit.building_use == "Not recorded"


def test_metadata_change_preserves_occupancy_and_location_history(client, actor):
    unit = HousingUnit.objects.create(label="Synthetic linked", property_type="BOARDING_HOUSE")
    household = Household.objects.create(label="Synthetic occupants")
    occupancy = HouseholdOccupancy.objects.create(household=household, housing_unit=unit)
    location = record_housing_location(
        housing_unit=unit,
        expected_location=None,
        created_by=actor,
        point=Point(2.5, 1.25, srid=4326),
        source="Synthetic source",
        collection_method="Synthetic manual",
        source_crs="EPSG:4326",
    )
    location_before = HousingLocation.objects.filter(pk=location.pk).values().get()
    occupancy_before = HouseholdOccupancy.objects.filter(pk=occupancy.pk).values().get()
    assert client.patch(detail(unit), {"building_use": "Institutional"}).status_code == 200
    assert HousingLocation.objects.filter(pk=location.pk).values().get() == location_before
    assert HouseholdOccupancy.objects.filter(pk=occupancy.pk).values().get() == occupancy_before
    assert HousingLocation.objects.filter(housing_unit=unit).count() == 1
    unit.refresh_from_db()
    assert unit.property_type == "BOARDING_HOUSE"


def test_additive_migration_preserves_existing_record_and_relationships():
    assert connection.vendor == "postgresql"
    executor = MigrationExecutor(connection)
    latest = executor.loader.graph.leaf_nodes()
    previous = ("households", "0004_housingunit_purok_sitio")
    try:
        executor.migrate([previous])
        apps = executor.loader.project_state([previous]).apps
        units = apps.get_model("households", "HousingUnit")
        households = apps.get_model("households", "Household")
        occupancies = apps.get_model("households", "HouseholdOccupancy")
        unit = units.objects.create(
            label="Synthetic pre-migration",
            property_type="RENTAL_PROPERTY",
            house_number="S-001",
            address_text="Synthetic address",
            purok_sitio="Synthetic purok",
            is_active=False,
        )
        before = units.objects.filter(pk=unit.pk).values().get()
        household = households.objects.create(label="Synthetic prior household")
        occupancy = occupancies.objects.create(household=household, housing_unit=unit)
        occupancy_before = occupancies.objects.filter(pk=occupancy.pk).values().get()
        # Complete deferred FK checks before additive DDL inside the test rollback
        # transaction. Never flush protected GIS tables at test teardown.
        with connection.cursor() as cursor:
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
        executor = MigrationExecutor(connection)
        executor.migrate(latest)
        apps = executor.loader.project_state(latest).apps
        after = (
            apps.get_model("households", "HousingUnit").objects.filter(pk=unit.pk).values().get()
        )
        assert after.pop("building_use") == "Not recorded"
        assert after == before
        assert (
            apps.get_model("households", "HouseholdOccupancy")
            .objects.filter(pk=occupancy.pk)
            .values()
            .get()
            == occupancy_before
        )
    finally:
        MigrationExecutor(connection).migrate(latest)
