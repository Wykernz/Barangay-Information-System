"""PostGIS integration tests; run explicitly with the native GIS runtime enabled."""

import uuid

import pytest
from django.conf import settings
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

from households.models import Household, HouseholdOccupancy, HousingUnit

pytestmark = [
    pytest.mark.django_db,
    pytest.mark.skipif(not settings.GIS_ENABLED, reason="Requires PostGIS, GDAL and GEOS"),
]


def test_household_location_roundtrip_revision_conflict_and_shared_house():
    from gis.models import HousingLocation

    actor = get_user_model().objects.create_superuser(username="synthetic-map-admin")
    client = APIClient()
    client.force_authenticate(actor)
    unit = HousingUnit.objects.create(label="Synthetic house")
    first = Household.objects.create(label="Synthetic household A")
    second = Household.objects.create(label="Synthetic household B")
    for household in (first, second):
        HouseholdOccupancy.objects.create(
            household=household, housing_unit=unit, valid_from=timezone.localdate()
        )
    url = f"/api/v1/gis/households/{first.pk}/location/"
    # Deliberately arbitrary test-only point; not a resident's actual location.
    payload = {
        "latitude": 1.25,
        "longitude": 2.5,
        "source": "Synthetic integration test",
        "expected_location": None,
        "expected_housing_unit": str(unit.pk),
    }
    saved = client.post(url, payload, format="json")
    assert saved.status_code == 201
    revision = saved.data["location"]["id"]
    assert saved.data["location"]["longitude"] == 2.5
    shared = client.get(f"/api/v1/gis/households/{second.pk}/")
    assert shared.data["location"]["id"] == revision
    assert client.post(url, payload, format="json").status_code == 409
    payload.update(expected_location=revision, longitude=2.75)
    corrected = client.post(url, payload, format="json")
    assert corrected.status_code == 201
    assert HousingLocation.objects.get(pk=revision).superseded_by_id == uuid.UUID(
        corrected.data["location"]["id"]
    )
    assert HousingLocation.objects.count() == 2
    assert corrected.data["location"]["verification_status"] == "unverified"
    assert Household.objects.count() == 2

    current = client.get("/api/v1/housing-locations/current/")
    assert current.status_code == 200
    assert current.data["count"] == 1
    assert current.data["results"][0]["id"] == corrected.data["location"]["id"]

    reader = get_user_model().objects.create_user(username="synthetic-location-reader")
    client.force_authenticate(reader)
    assert client.get("/api/v1/housing-locations/current/").status_code == 403


def test_direct_location_operation_id_is_idempotent_and_rejects_changed_retry():
    from gis.models import HousingLocation

    actor = get_user_model().objects.create_superuser(username="synthetic-retry-editor")
    client = APIClient()
    client.force_authenticate(actor)
    unit = HousingUnit.objects.create(label="Synthetic retry house")
    operation_id = uuid.uuid4()
    payload = {
        "housing_unit": str(unit.pk),
        "coordinates": [2.5, 1.25],
        "expected_location": None,
        "operation_id": str(operation_id),
        "source": "Synthetic retry",
        "collection_method": "Staff map selection",
        "source_crs": "EPSG:4326",
    }
    url = "/api/v1/housing-locations/"
    first = client.post(url, payload, format="json")
    assert first.status_code == 201
    assert first.data["id"] == str(operation_id)
    retry = client.post(url, payload, format="json")
    assert retry.status_code == 201
    assert retry.data["id"] == first.data["id"]
    assert HousingLocation.objects.filter(housing_unit=unit).count() == 1
    changed = client.post(url, {**payload, "coordinates": [2.6, 1.25]}, format="json")
    assert changed.status_code == 409
    assert HousingLocation.objects.filter(housing_unit=unit).count() == 1


def test_verification_rejects_superseded_revision_and_preserves_history():
    from gis.models import HousingLocation

    actor = get_user_model().objects.create_superuser(username="synthetic-verifier")
    client = APIClient()
    client.force_authenticate(actor)
    unit = HousingUnit.objects.create(label="Synthetic verification property")
    first = client.post(
        "/api/v1/housing-locations/",
        {
            "housing_unit": str(unit.pk),
            "coordinates": [2.5, 1.25],
            "expected_location": None,
            "source": "Synthetic test",
            "collection_method": "Test selection",
            "source_crs": "EPSG:4326",
        },
        format="json",
    )
    assert first.status_code == 201
    second = client.post(
        "/api/v1/housing-locations/",
        {
            "housing_unit": str(unit.pk),
            "coordinates": [2.75, 1.25],
            "expected_location": first.data["id"],
            "source": "Synthetic correction",
            "collection_method": "Test selection",
            "source_crs": "EPSG:4326",
        },
        format="json",
    )
    assert second.status_code == 201
    stale = client.post(
        "/api/v1/housing-locations/",
        {
            "housing_unit": str(unit.pk),
            "coordinates": [2.8, 1.25],
            "expected_location": first.data["id"],
            "source": "Synthetic stale correction",
            "collection_method": "Test selection",
            "source_crs": "EPSG:4326",
        },
        format="json",
    )
    assert stale.status_code == 409
    assert HousingLocation.objects.count() == 2
    stale_url = f"/api/v1/housing-locations/{first.data['id']}/verify/"
    assert client.post(stale_url).status_code == 409
    assert HousingLocation.objects.get(pk=first.data["id"]).verified_at is None
    current_url = f"/api/v1/housing-locations/{second.data['id']}/verify/"
    assert client.post(current_url).status_code == 200
    assert client.post(current_url).status_code == 409
    assert HousingLocation.objects.get(pk=second.data["id"]).verification_status == "verified"


def test_no_housing_assignment_rejects_save_and_permissions_are_required():
    actor = get_user_model().objects.create_superuser(username="synthetic-map-admin")
    household = Household.objects.create(label="Synthetic unassigned household")
    client = APIClient()
    client.force_authenticate(actor)
    url = f"/api/v1/gis/households/{household.pk}/location/"
    assert (
        client.post(
            url,
            {
                "latitude": 1,
                "longitude": 2,
                "source": "Synthetic test",
                "expected_location": None,
                "expected_housing_unit": str(uuid.uuid4()),
            },
            format="json",
        ).status_code
        == 400
    )
    reader = get_user_model().objects.create_user(username="synthetic-unprivileged")
    client.force_authenticate(reader)
    assert client.get(f"/api/v1/gis/households/{household.pk}/").status_code == 403


def test_direct_location_creation_rejects_inactive_and_ambiguous_properties():
    from django.contrib.gis.geos import Point

    from gis.models import HousingLocation

    actor = get_user_model().objects.create_superuser(username="synthetic-location-editor")
    client = APIClient()
    client.force_authenticate(actor)
    inactive = HousingUnit.objects.create(label="Synthetic inactive property", is_active=False)
    payload = {
        "housing_unit": str(inactive.pk),
        "coordinates": [2.5, 1.25],
        "expected_location": None,
        "source": "Synthetic test",
        "collection_method": "Test selection",
        "source_crs": "EPSG:4326",
    }
    missing_token = {key: value for key, value in payload.items() if key != "expected_location"}
    assert (
        client.post("/api/v1/housing-locations/", missing_token, format="json").status_code == 400
    )
    assert client.post("/api/v1/housing-locations/", payload, format="json").status_code == 400
    assert HousingLocation.objects.count() == 0

    unit = HousingUnit.objects.create(label="Synthetic ambiguous property")
    for longitude in (2.5, 2.6):
        HousingLocation.objects.create(
            housing_unit=unit,
            point=Point(longitude, 1.25, srid=4326),
            source="Synthetic legacy conflict",
            collection_method="Test selection",
            source_crs="EPSG:4326",
        )
    payload["housing_unit"] = str(unit.pk)
    assert client.post("/api/v1/housing-locations/", payload, format="json").status_code == 409
    assert HousingLocation.objects.count() == 2
    assert HousingLocation.objects.filter(superseded_by__isnull=True).count() == 2


def test_property_location_summary_counts_properties_and_requires_both_reads():
    from django.contrib.auth.models import Permission
    from django.contrib.gis.geos import Point

    from gis.models import HousingLocation

    actor = get_user_model().objects.create_superuser(username="synthetic-summary-admin")
    client = APIClient()
    client.force_authenticate(actor)
    units = [HousingUnit.objects.create(label=f"Synthetic summary {i}") for i in range(5)]
    for unit, longitude, state in (
        (units[1], 2.1, "verified"),
        (units[2], 2.2, "unverified"),
        (units[3], 2.3, "rejected"),
        (units[4], 2.4, "unverified"),
        (units[4], 2.5, "verified"),
    ):
        HousingLocation.objects.create(
            housing_unit=unit,
            point=Point(longitude, 1.25, srid=4326),
            source="Synthetic summary",
            collection_method="Test selection",
            source_crs="EPSG:4326",
            verification_status=state,
        )
    response = client.get("/api/v1/housing-locations/property-summary/")
    assert response.status_code == 200
    assert response.data == {
        "total": 5,
        "active": 5,
        "unmapped": 1,
        "mapped": 2,
        "verified": 1,
        "pending": 1,
        "rejected": 1,
        "review": 1,
        "mapping_percent": 40,
    }
    reader = get_user_model().objects.create_user(username="synthetic-location-only")
    reader.user_permissions.add(Permission.objects.get(codename="view_housinglocation"))
    client.force_authenticate(reader)
    assert client.get("/api/v1/housing-locations/property-summary/").status_code == 403
    reader.user_permissions.clear()
    reader.user_permissions.add(Permission.objects.get(codename="view_housingunit"))
    assert client.get("/api/v1/housing-locations/property-summary/").status_code == 403


def test_direct_location_write_requires_change_permission_as_well_as_add():
    from django.contrib.auth.models import Permission

    from gis.models import HousingLocation

    unit = HousingUnit.objects.create(label="Synthetic permission property")
    actor = get_user_model().objects.create_user(username="synthetic-add-only")
    actor.user_permissions.add(Permission.objects.get(codename="add_housinglocation"))
    client = APIClient()
    client.force_authenticate(actor)
    response = client.post(
        "/api/v1/housing-locations/",
        {
            "housing_unit": str(unit.pk),
            "coordinates": [2.5, 1.25],
            "expected_location": None,
            "source": "Synthetic permission test",
            "collection_method": "Test selection",
            "source_crs": "EPSG:4326",
        },
        format="json",
    )
    assert response.status_code == 403
    assert HousingLocation.objects.count() == 0
    actor.user_permissions.add(Permission.objects.get(codename="change_housinglocation"))
    client.force_authenticate(actor)
    assert client.post(f"/api/v1/housing-locations/{uuid.uuid4()}/verify/").status_code == 403


def test_registry_breakdown_uses_recorded_puroks_without_inferring_shared_property_location():
    from households.models import Family

    actor = get_user_model().objects.create_superuser(username="synthetic-gis-summary")
    client = APIClient()
    client.force_authenticate(actor)
    HousingUnit.objects.create(label="Synthetic unit A", purok_sitio="Purok 1")
    HousingUnit.objects.create(label="Synthetic unit B", purok_sitio="")
    household = Household.objects.create(label="Synthetic household", purok_sitio="Purok 2")
    Family.objects.create(label="Synthetic family", household=household)
    response = client.get("/api/v1/housing-locations/registry-breakdown/")
    assert response.status_code == 200
    assert response.data["property_puroks"] == {"Purok 1": 1, "Not recorded": 1}
    assert response.data["household_puroks"] == {"Purok 2": 1}
    assert response.data["family_puroks"] == {"Purok 2": 1}
    assert response.data["resident_puroks"] == {}
    assert response.data["snapshot_consistent"] is False
    reader = get_user_model().objects.create_user(username="synthetic-partial-gis-reader")
    client.force_authenticate(reader)
    assert client.get("/api/v1/housing-locations/registry-breakdown/").status_code == 403


@pytest.mark.parametrize(
    "endpoint",
    [
        "",
        "current/",
        "geojson/",
        "{location_id}/",
    ],
)
@pytest.mark.parametrize(
    ("permissions", "expected_status"),
    [
        ((), 403),
        (("view_housinglocation",), 403),
        (("view_housingunit",), 403),
        (
            ("view_housinglocation", "view_housingunit"),
            200,
        ),
    ],
)
def test_location_reads_require_both_permissions(endpoint, permissions, expected_status):
    from django.contrib.auth.models import Permission
    from django.contrib.gis.geos import Point

    from gis.models import HousingLocation

    unit = HousingUnit.objects.create(label="Synthetic authorization property")

    location = HousingLocation.objects.create(
        housing_unit=unit,
        point=Point(2.5, 1.25, srid=4326),
        source="Synthetic authorization test",
        collection_method="Test selection",
        source_crs="EPSG:4326",
    )

    actor = get_user_model().objects.create_user(username="synthetic-permission-reader")

    permission_apps = {
        "view_housinglocation": "gis",
        "view_housingunit": "households",
    }

    for codename in permissions:
        actor.user_permissions.add(
            Permission.objects.get(
                content_type__app_label=permission_apps[codename],
                codename=codename,
            )
        )

    client = APIClient()
    client.force_authenticate(actor)

    suffix = endpoint.format(location_id=location.pk)
    response = client.get(f"/api/v1/housing-locations/{suffix}")

    assert response.status_code == expected_status
