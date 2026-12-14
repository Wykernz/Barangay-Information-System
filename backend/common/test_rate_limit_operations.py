"""Real session HTTP admission, persistence and encrypted-queue replay contracts."""

from io import BytesIO
from uuid import uuid4

import pytest
from django.conf import settings
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client
from PIL import Image

from common.test_rate_limits import configure
from households.models import HousingUnit
from profiling.models import Resident


@pytest.fixture
def staff_client(django_user_model):
    user = django_user_model.objects.create_superuser(username="synthetic-sec01-operator")
    client = Client()
    client.force_login(user)
    return client, user


@pytest.mark.django_db
def test_write_rejection_leaves_no_partial_record(settings, staff_client):
    client, _ = staff_client
    configure(settings, write=1)
    payload = {"given_name": "Synthetic", "family_name": "Test", "birth_date": "2000-01-01"}
    first = client.post("/api/v1/residents/", payload, content_type="application/json")
    assert first.status_code == 201
    response = client.post("/api/v1/residents/", payload, content_type="application/json")
    assert response.status_code == 429
    assert Resident.objects.count() == 1
    assert client.get("/api/v1/residents/").status_code == 200


def upload():
    data = BytesIO()
    Image.new("RGB", (2, 2), color="blue").save(data, format="PNG")
    return SimpleUploadedFile("synthetic.png", data.getvalue(), content_type="image/png")


@pytest.mark.django_db
def test_photo_throttle_before_file_persistence(settings, staff_client, tmp_path):
    from rest_framework.test import APIClient

    _, user = staff_client
    client = APIClient()
    client.force_login(user)
    settings.PRIVATE_MEDIA_ROOT = tmp_path
    configure(settings, photo=1)
    payload = {"given_name": "Synthetic", "family_name": "Photo", "birth_date": "2000-01-01"}
    first = client.post("/api/v1/residents/", {**payload, "photo": upload()}, format="multipart")
    assert first.status_code == 201
    before = sorted(path for path in tmp_path.rglob("*") if path.is_file())
    second = client.post("/api/v1/residents/", {**payload, "photo": upload()}, format="multipart")
    assert second.status_code == 429
    assert 1 <= int(second["Retry-After"]) <= 60
    assert Resident.objects.count() == 1
    assert sorted(path for path in tmp_path.rglob("*") if path.is_file()) == before
    # Non-photo creation and photo retrieval do not consume upload budgets.
    assert client.post("/api/v1/residents/", payload, format="json").status_code == 201
    response = client.get(first.json()["photo_url"])
    assert response.status_code == 200
    response.close()


@pytest.mark.django_db
def test_upload_counter_failure_has_no_file_or_database_side_effects(
    settings,
    staff_client,
    tmp_path,
    monkeypatch,
):
    from unittest.mock import Mock

    from rest_framework.test import APIClient

    from common.rate_limits import LimiterUnavailable

    _, user = staff_client
    client = APIClient()
    client.force_login(user)
    settings.PRIVATE_MEDIA_ROOT = tmp_path
    monkeypatch.setattr(
        "common.rate_limit_throttles.consume",
        Mock(side_effect=LimiterUnavailable),
    )
    response = client.post(
        "/api/v1/residents/",
        {
            "given_name": "Synthetic",
            "family_name": "Photo",
            "birth_date": "2000-01-01",
            "photo": upload(),
        },
        format="multipart",
    )
    assert response.status_code == 503
    assert not Resident.objects.exists()
    assert not list(tmp_path.rglob("*.jpg"))


@pytest.mark.django_db
@pytest.mark.skipif(not settings.GIS_ENABLED, reason="Native GIS acceptance required")
def test_gis_rejected_command_can_replay_without_duplicate_or_revision_loss(settings, staff_client):
    from gis.models import HousingLocation

    client, user = staff_client
    configure(settings, gis=1)
    unit = HousingUnit.objects.create(label="Synthetic SEC-01 property", created_by=user)
    operation = str(uuid4())
    command = {
        "housing_unit": str(unit.pk),
        "operation_id": operation,
        "expected_location": None,
        "coordinates": [2.5, 1.25],
        "source": "Synthetic SEC-01 capture",
        "collection_method": "Manual test",
        "source_crs": "EPSG:4326",
        "accuracy_m": None,
    }
    first = client.post("/api/v1/housing-locations/", command, content_type="application/json")
    assert first.status_code == 201
    assert first.json()["id"] == operation
    queued = {**command, "operation_id": str(uuid4()), "expected_location": operation}
    response = client.post(
        "/api/v1/housing-locations/",
        queued,
        content_type="application/json",
        HTTP_X_OFFLINE_SYNC="true",
    )
    assert response.status_code == 429
    assert HousingLocation.objects.count() == 1
    assert HousingLocation.objects.get(pk=operation).superseded_by_id is None
    # Expiry/re-admission stands in for the later explicit manual upload.
    cache.clear()
    retry = client.post("/api/v1/housing-locations/", command, content_type="application/json")
    assert retry.status_code == 201
    assert retry.json()["id"] == operation
    assert HousingLocation.objects.count() == 1
    cache.clear()
    correction = client.post("/api/v1/housing-locations/", queued, content_type="application/json")
    assert correction.status_code == 201
    assert HousingLocation.objects.count() == 2
    assert str(HousingLocation.objects.get(pk=operation).superseded_by_id) == queued["operation_id"]
    cache.clear()
    stale = {**command, "operation_id": str(uuid4())}
    conflict = client.post("/api/v1/housing-locations/", stale, content_type="application/json")
    assert conflict.status_code == 409
    assert HousingLocation.objects.count() == 2


@pytest.mark.django_db
@pytest.mark.skipif(not settings.GIS_ENABLED, reason="Native GIS acceptance required")
def test_gis_cache_failure_cannot_append_revision(staff_client, monkeypatch):
    from unittest.mock import Mock

    from common.rate_limits import LimiterUnavailable
    from gis.models import HousingLocation

    client, user = staff_client
    unit = HousingUnit.objects.create(label="Synthetic unavailable property", created_by=user)
    monkeypatch.setattr(
        "common.rate_limit_middleware.consume",
        Mock(side_effect=LimiterUnavailable),
    )
    response = client.post(
        "/api/v1/housing-locations/",
        {
            "housing_unit": str(unit.pk),
            "operation_id": str(uuid4()),
            "expected_location": None,
            "coordinates": [2.5, 1.25],
            "source": "Synthetic",
            "collection_method": "Manual",
            "source_crs": "EPSG:4326",
        },
        content_type="application/json",
    )
    assert response.status_code == 503
    assert not HousingLocation.objects.exists()
