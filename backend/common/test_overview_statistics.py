
from datetime import date, timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient

from profiling.models import FormDefinition, Resident

from .overview import AGE_GROUPS, birthdate_cutoff, resident_statistics


@pytest.fixture
def actor(django_user_model):
    return django_user_model.objects.create_superuser(
        username="synthetic-overview-admin",
        email="overview@example.invalid",
        password="Synthetic-test-password-2026!",
    )


@pytest.fixture
def form_definition(actor):
    return FormDefinition.objects.create(
        module=FormDefinition.Module.RESIDENTS,
        name="Synthetic Overview Form",
        version=1,
        status=FormDefinition.Status.ACTIVE,
        created_by=actor,
    )


@pytest.mark.parametrize(
    "today,years,expected",
    [
        (date(2026, 12, 13), 18, date(2008, 12, 13)),
        (date(2024, 2, 29), 1, date(2023, 2, 28)),
        (date(2024, 2, 29), 4, date(2020, 2, 29)),
        (date(2025, 2, 28), 25, date(2000, 2, 28)),
    ],
)
def test_birthdate_cutoff(today, years, expected):
    assert birthdate_cutoff(today, years) == expected


@pytest.mark.django_db
@pytest.mark.parametrize(
    "today",
    [
        date(2026, 12, 13),
        date(2024, 2, 29),
        date(2025, 2, 28),
    ],
)
def test_age_distribution_matches_existing_age_calculation(
    actor,
    form_definition,
    today,
):
    birthdates = [None, today]

    for maximum_age, _ in AGE_GROUPS:
        cutoff = birthdate_cutoff(today, maximum_age + 1)

        birthdates.extend(
            [
                cutoff - timedelta(days=1),
                cutoff,
                cutoff + timedelta(days=1),
            ]
        )

    birthdates.append(date(2000, 2, 29))

    expected = {label: 0 for _, label in AGE_GROUPS}
    expected["75+ (classification pending)"] = 0
    expected["Not recorded"] = 0

    for index, birthdate in enumerate(birthdates):
        resident = Resident.objects.create(
            given_name=f"Synthetic {index}",
            family_name="Age Test",
            birth_date=birthdate,
            form_definition=form_definition,
            created_by=actor,
        )

        age = resident.age_at(today)

        if age is None:
            expected["Not recorded"] += 1
            continue

        label = next(
            (
                name
                for maximum_age, name in AGE_GROUPS
                if age <= maximum_age
            ),
            "75+ (classification pending)",
        )

        expected[label] += 1

    queryset = Resident.objects.filter(
        form_definition=form_definition,
        is_archived=False,
    )

    counts, age_groups = resident_statistics(queryset, today)

    assert age_groups == expected
    assert counts["registered_persons"] == len(birthdates)
    assert sum(age_groups.values()) == len(birthdates)


@pytest.mark.django_db
def test_resident_statistics_use_one_query(
    actor,
    form_definition,
):
    Resident.objects.create(
        given_name="Synthetic",
        family_name="Query Test",
        birth_date=date(2000, 6, 15),
        form_definition=form_definition,
        created_by=actor,
    )

    queryset = Resident.objects.filter(
        form_definition=form_definition,
        is_archived=False,
    )

    with CaptureQueriesContext(connection) as queries:
        counts, age_groups = resident_statistics(
            queryset,
            date(2026, 12, 13),
        )

    assert len(queries) == 1
    assert counts["registered_persons"] == 1
    assert sum(age_groups.values()) == 1


@pytest.mark.django_db
def test_resident_statistics_exclude_archived_records(
    actor,
    form_definition,
):
    for archived in (False, True):
        Resident.objects.create(
            given_name="Synthetic",
            family_name="Archive Test",
            birth_date=date(2000, 6, 15),
            residency_classification="RESIDENT",
            verification_status=Resident.VerificationStatus.VERIFIED,
            is_archived=archived,
            form_definition=form_definition,
            created_by=actor,
        )

    queryset = Resident.objects.filter(
        form_definition=form_definition,
        is_archived=False,
    )

    counts, age_groups = resident_statistics(
        queryset,
        date(2026, 12, 13),
    )

    assert counts["registered_persons"] == 1
    assert counts["verified_residents"] == 1
    assert counts["resident_count"] == 1
    assert sum(age_groups.values()) == 1


@pytest.mark.django_db
def test_empty_registry_returns_zero_counts(form_definition):
    queryset = Resident.objects.filter(
        form_definition=form_definition,
    )

    counts, age_groups = resident_statistics(
        queryset,
        date(2026, 12, 13),
    )

    assert all(value == 0 for value in counts.values())
    assert all(value == 0 for value in age_groups.values())


@pytest.mark.django_db
def test_overview_preserves_response_contract(actor):
    client = APIClient()
    client.force_authenticate(user=actor)

    response = client.get("/api/v1/overview/")

    assert response.status_code == 200, response.data

    expected_fields = {
        "as_of",
        "registered_persons",
        "verified_residents",
        "active_households",
        "registered_families",
        "housing_units",
        "occupied_units",
        "mapped_units",
        "age_groups",
        "household_sizes",
        "water_sources",
        "sanitation",
        "data_quality",
        "residency",
        "sex",
    }

    assert set(response.data) == expected_fields


@pytest.mark.django_db
def test_overview_rejects_user_without_registry_permissions(
    django_user_model,
):
    user = django_user_model.objects.create_user(
        username="synthetic-unprivileged-overview",
    )

    client = APIClient()
    client.force_authenticate(user=user)

    response = client.get("/api/v1/overview/")

    assert response.status_code == 403


@pytest.mark.django_db
def test_residency_and_sex_statistics(
    actor,
    form_definition,
):
    records = [
        ("RESIDENT", "Male", "VERIFIED", date(2000, 1, 1)),
        ("NON_RESIDENT", "Female", "VERIFIED", date(2001, 1, 1)),
        (None, "Not recorded", "UNVERIFIED", None),
    ]

    for index, (classification, sex, verification, birthdate) in enumerate(records):
        Resident.objects.create(
            given_name=f"Synthetic {index}",
            family_name="Distribution Test",
            birth_date=birthdate,
            residency_classification=classification,
            sex=sex,
            verification_status=verification,
            form_definition=form_definition,
            created_by=actor,
        )

    queryset = Resident.objects.filter(
        form_definition=form_definition,
        is_archived=False,
    )

    counts, age_groups = resident_statistics(
        queryset,
        date(2026, 12, 13),
    )

    assert counts["registered_persons"] == 3
    assert counts["verified_residents"] == 1
    assert counts["resident_count"] == 1
    assert counts["non_resident_count"] == 1
    assert counts["pending_classification"] == 1
    assert counts["male_count"] == 1
    assert counts["female_count"] == 1
    assert counts["other_sex_count"] == 1
    assert counts["missing_birthdate"] == 1
    assert counts["awaiting_verification"] == 1
    assert sum(age_groups.values()) == 3
