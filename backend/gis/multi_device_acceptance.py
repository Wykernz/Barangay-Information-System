"""Standalone synthetic multi-device synchronization acceptance.

Run only through a fresh isolated PostgreSQL acceptance cluster.
Never execute against an operational database.
"""

import os
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import close_old_connections, connections
from rest_framework.test import APIClient

from households.models import HousingUnit


URL = "/api/v1/housing-locations/"


def verify_database():
    if os.environ.get("BIMS_ISOLATED_CONCURRENCY") != "1":
        raise RuntimeError("Explicit isolated acceptance opt-in required.")

    if not settings.GIS_ENABLED:
        raise RuntimeError("Native PostGIS is required.")

    connection = connections["default"]
    config = connection.settings_dict

    port = str(config.get("PORT") or "")

    checks = {
        "database_name": config["NAME"] == "bims_test_base",
        "database_user": config["USER"] == "bims_test",
        "loopback_host": config["HOST"] == "127.0.0.1",
        "matching_port": port == os.environ.get("POSTGRES_PORT"),
        "isolated_port": (
            port.isdigit()
            and 1024 < int(port) <= 65535
            and port not in ("5432", "55432")
        ),
        "autocommit": connection.get_autocommit(),
    }

    failures = [
        name for name, passed in checks.items() if not passed
    ]

    if failures:
        raise RuntimeError(
            "Database safety checks failed: " + ", ".join(failures)
        )

    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT current_database(), current_user, inet_server_port()"
        )
        database, user, server_port = cursor.fetchone()

    if (
        database != "bims_test_base"
        or user != "bims_test"
        or str(server_port) != port
    ):
        raise RuntimeError("Connected database identity mismatch.")

    print("PASS: Isolated database identity verified.")


def create_actors():
    users = get_user_model().objects
    suffix = uuid4().hex

    return (
        users.create_superuser(
            username=f"synthetic-device-a-{suffix}"
        ),
        users.create_superuser(
            username=f"synthetic-device-b-{suffix}"
        ),
    )


def payload(unit, expected=None, operation=None, longitude=2.5):
    return {
        "housing_unit": str(unit.pk),
        "coordinates": [longitude, 1.25],
        "expected_location": str(expected) if expected else None,
        "operation_id": str(operation or uuid4()),
        "source": "Synthetic multi-device capture",
        "collection_method": "Manual coordinate entry",
        "source_crs": "EPSG:4326",
    }


def submit(actor_id, command, barrier):
    close_old_connections()

    try:
        actor = get_user_model().objects.get(pk=actor_id)

        client = APIClient()
        client.force_authenticate(actor)

        barrier.wait(timeout=15)

        response = client.post(URL, command, format="json")

        if not hasattr(response, "data"):
            raise AssertionError(
                f"Unexpected Django response: "
                f"HTTP {response.status_code}; "
                f"type={type(response).__name__}; "
                f"content_type={response.get('Content-Type')}"
            )

        return response.status_code, response.data

    finally:
        connections.close_all()


def concurrent_uploads(actor_a, command_a, actor_b, command_b):
    barrier = Barrier(2)

    with ThreadPoolExecutor(max_workers=2) as executor:
        first = executor.submit(
            submit, actor_a.pk, command_a, barrier
        )

        second = executor.submit(
            submit, actor_b.pk, command_b, barrier
        )

        return (
            first.result(timeout=30),
            second.result(timeout=30),
        )


def test_independent_properties_synchronize(actors):
    from gis.models import HousingLocation

    first = HousingUnit.objects.create(
        label="Synthetic property A"
    )

    second = HousingUnit.objects.create(
        label="Synthetic property B"
    )

    results = concurrent_uploads(
        actors[0],
        payload(first),
        actors[1],
        payload(second),
    )

    assert [result[0] for result in results] == [201, 201]

    for unit in (first, second):
        assert HousingLocation.objects.filter(
            housing_unit=unit,
            superseded_by__isnull=True,
        ).count() == 1


def test_concurrent_first_capture_has_one_winner(actors):
    from gis.models import HousingLocation

    unit = HousingUnit.objects.create(
        label="Synthetic shared property"
    )

    results = concurrent_uploads(
        actors[0],
        payload(unit),
        actors[1],
        payload(unit, longitude=2.75),
    )

    assert sorted(result[0] for result in results) == [201, 409]

    assert HousingLocation.objects.filter(
        housing_unit=unit
    ).count() == 1

    assert HousingLocation.objects.filter(
        housing_unit=unit,
        superseded_by__isnull=True,
    ).count() == 1


def test_concurrent_corrections_preserve_history(actors):
    from gis.models import HousingLocation

    unit = HousingUnit.objects.create(
        label="Synthetic correction property"
    )

    client = APIClient()
    client.force_authenticate(actors[0])

    initial = client.post(
        URL,
        payload(unit),
        format="json",
    )

    assert initial.status_code == 201

    original_id = initial.data["id"]

    results = concurrent_uploads(
        actors[0],
        payload(unit, expected=original_id, longitude=2.6),
        actors[1],
        payload(unit, expected=original_id, longitude=2.7),
    )

    assert sorted(result[0] for result in results) == [201, 409]

    revisions = HousingLocation.objects.filter(
        housing_unit=unit
    )

    assert revisions.count() == 2

    current = revisions.get(superseded_by__isnull=True)
    original = revisions.get(pk=original_id)

    assert original.superseded_by_id == current.pk
    assert original.point.x == 2.5
    assert current.point.x in (2.6, 2.7)


def test_concurrent_identical_replay_creates_one_revision(actors):
    from gis.models import HousingLocation

    unit = HousingUnit.objects.create(
        label="Synthetic retry property"
    )

    command = payload(unit)

    results = concurrent_uploads(
        actors[0],
        command,
        actors[0],
        command.copy(),
    )

    assert [result[0] for result in results] == [201, 201]

    assert results[0][1]["id"] == results[1][1]["id"]
    assert results[0][1]["id"] == command["operation_id"]

    assert HousingLocation.objects.filter(
        housing_unit=unit
    ).count() == 1


def test_concurrent_uuid_reuse_across_properties_is_rejected(actors):
    from gis.models import HousingLocation

    first = HousingUnit.objects.create(
        label="Synthetic UUID property A"
    )

    second = HousingUnit.objects.create(
        label="Synthetic UUID property B"
    )

    operation = uuid4()

    results = concurrent_uploads(
        actors[0],
        payload(first, operation=operation),
        actors[1],
        payload(second, operation=operation),
    )

    assert sorted(result[0] for result in results) == [201, 409]

    assert HousingLocation.objects.filter(
        pk=operation
    ).count() == 1

    assert HousingLocation.objects.filter(
        housing_unit__in=[first, second]
    ).count() == 1

def run_acceptance():
    verify_database()

    required_tables = {
        "accounts_user",
        "households_housingunit",
        "gis_housinglocation",
    }

    connection = connections["default"]

    if not required_tables.issubset(
        set(connection.introspection.table_names())
    ):
        raise RuntimeError("Required database tables are missing.")

    scenarios = (
        test_independent_properties_synchronize,
        test_concurrent_first_capture_has_one_winner,
        test_concurrent_corrections_preserve_history,
        test_concurrent_identical_replay_creates_one_revision,
        test_concurrent_uuid_reuse_across_properties_is_rejected,
    )

    passed = 0

    try:
        for scenario in scenarios:
            actors = create_actors()

            scenario(actors)

            passed += 1
            print(f"PASS: {scenario.__name__}", flush=True)

        print(
            f"PASS: {passed}/{len(scenarios)} "
            "native concurrency scenarios completed.",
            flush=True,
        )

    finally:
        connections.close_all()
