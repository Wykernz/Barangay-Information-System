from datetime import date, timedelta
from unittest.mock import patch
from uuid import uuid4

import pytest
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.utils import timezone
from rest_framework.test import APIClient

from audit.models import AuditEvent
from households.models import (
    Household,
    HouseholdMembership,
    HousingOccupant,
    HousingUnit,
)
from profiling.models import FormDefinition, Resident, ResidentRevision
from profiling.resident_records import save_resident_profile

pytestmark = pytest.mark.django_db

RESIDENTS_URL = "/api/v1/residents/"


@pytest.fixture
def actor():
    return get_user_model().objects.create_superuser(
        username="resident-lifecycle-admin",
        email="resident-lifecycle@example.invalid",
        password="synthetic-test-password",
    )


@pytest.fixture
def client(actor):
    api_client = APIClient()
    api_client.force_authenticate(user=actor)
    return api_client


@pytest.fixture
def definition(actor):
    return FormDefinition.objects.create(
        name="Synthetic Resident Lifecycle Form",
        module="residents",
        version=1,
        status=FormDefinition.Status.ACTIVE,
        created_by=actor,
    )


@pytest.fixture
def resident(actor, definition):
    return Resident.objects.create(
        given_name="Synthetic",
        family_name="Lifecycle Test",
        birth_date=date(2000, 6, 15),
        sex="Not recorded",
        civil_status="Not recorded",
        residency_classification="RESIDENT",
        residency_status="Not recorded",
        record_status="Not recorded",
        form_definition=definition,
        created_by=actor,
    )


@pytest.fixture
def household(actor):
    return Household.objects.create(
        label="Synthetic Lifecycle Household",
        created_by=actor,
    )


@pytest.fixture
def housing_unit(actor):
    return HousingUnit.objects.create(
        label="Synthetic Lifecycle Housing",
        created_by=actor,
    )


def resident_url(resident):
    return f"{RESIDENTS_URL}{resident.pk}/"


def archive_url(resident):
    return f"{resident_url(resident)}archive/"


def restore_url(resident):
    return f"{resident_url(resident)}restore/"


def revision_count(resident):
    return ResidentRevision.objects.filter(resident=resident).count()


def audit_count(resident):
    return AuditEvent.objects.filter(
        target_type="profiling.resident",
        target_id=resident.pk,
    ).count()


def relationship_snapshot(resident):
    return {
        "memberships": list(
            HouseholdMembership.objects.filter(resident=resident).order_by("pk").values()
        ),
        "housing": list(HousingOccupant.objects.filter(resident=resident).order_by("pk").values()),
    }


def create_relationship(
    *,
    kind,
    resident,
    household,
    housing_unit,
    actor,
    start,
    end,
):
    if kind == "membership":
        return HouseholdMembership.objects.create(
            resident=resident,
            household=household,
            relationship="Member",
            valid_from=start,
            valid_to=end,
            created_by=actor,
        )

    return HousingOccupant.objects.create(
        resident=resident,
        housing_unit=housing_unit,
        valid_from=start,
        valid_to=end,
        created_by=actor,
    )


def test_archive_resident_without_relationships(client, resident, actor):
    revisions_before = revision_count(resident)
    audits_before = audit_count(resident)

    response = client.post(
        archive_url(resident),
        {},
        format="json",
    )

    assert response.status_code == 200, response.data
    assert response.data["is_archived"] is True

    resident.refresh_from_db()
    assert resident.is_archived is True

    assert revision_count(resident) == revisions_before + 1
    assert audit_count(resident) == audits_before + 1

    revision = ResidentRevision.objects.filter(resident=resident).latest("changed_at")

    assert revision.changed_by_id == actor.pk
    assert revision.snapshot["is_archived"] is True


@pytest.mark.parametrize(
    "kind",
    ["membership", "housing"],
)
@pytest.mark.parametrize(
    ("start_offset", "end_offset"),
    [
        (-10, None),
        (-10, 0),
        (-10, 5),
        (5, None),
        (5, 10),
    ],
    ids=[
        "open-current",
        "ends-today",
        "ends-in-future",
        "scheduled-open",
        "scheduled-finite",
    ],
)
def test_archive_blocks_unresolved_relationships(
    client,
    resident,
    household,
    housing_unit,
    actor,
    kind,
    start_offset,
    end_offset,
):
    today = timezone.localdate()

    create_relationship(
        kind=kind,
        resident=resident,
        household=household,
        housing_unit=housing_unit,
        actor=actor,
        start=today + timedelta(days=start_offset),
        end=(None if end_offset is None else today + timedelta(days=end_offset)),
    )

    before = relationship_snapshot(resident)
    revisions_before = revision_count(resident)
    audits_before = audit_count(resident)

    response = client.post(
        archive_url(resident),
        {},
        format="json",
    )

    assert response.status_code == 409, response.data

    resident.refresh_from_db()
    assert resident.is_archived is False

    assert relationship_snapshot(resident) == before
    assert revision_count(resident) == revisions_before
    assert audit_count(resident) == audits_before


@pytest.mark.parametrize(
    "kind",
    ["membership", "housing"],
)
def test_archive_and_restore_preserve_completed_history(
    client,
    resident,
    household,
    housing_unit,
    actor,
    kind,
):
    today = timezone.localdate()

    create_relationship(
        kind=kind,
        resident=resident,
        household=household,
        housing_unit=housing_unit,
        actor=actor,
        start=today - timedelta(days=30),
        end=today - timedelta(days=1),
    )

    before = relationship_snapshot(resident)

    archived = client.post(
        archive_url(resident),
        {},
        format="json",
    )

    assert archived.status_code == 200, archived.data
    assert archived.data["is_archived"] is True
    assert relationship_snapshot(resident) == before

    restored = client.post(
        restore_url(resident),
        {},
        format="json",
    )

    assert restored.status_code == 200, restored.data
    assert restored.data["is_archived"] is False

    resident.refresh_from_db()

    assert resident.is_archived is False
    assert relationship_snapshot(resident) == before


def test_archive_is_idempotent(client, resident):
    first = client.post(
        archive_url(resident),
        {},
        format="json",
    )

    assert first.status_code == 200, first.data

    resident.refresh_from_db()

    timestamp = resident.updated_at
    revisions_before = revision_count(resident)
    audits_before = audit_count(resident)

    second = client.post(
        archive_url(resident),
        {},
        format="json",
    )

    assert second.status_code == 200, second.data
    assert second.data["is_archived"] is True

    resident.refresh_from_db()

    assert resident.updated_at == timestamp
    assert revision_count(resident) == revisions_before
    assert audit_count(resident) == audits_before


def test_restore_is_idempotent(client, resident):
    archived = client.post(
        archive_url(resident),
        {},
        format="json",
    )

    assert archived.status_code == 200, archived.data

    restored = client.post(
        restore_url(resident),
        {},
        format="json",
    )

    assert restored.status_code == 200, restored.data

    resident.refresh_from_db()

    timestamp = resident.updated_at
    revisions_before = revision_count(resident)
    audits_before = audit_count(resident)

    repeated = client.post(
        restore_url(resident),
        {},
        format="json",
    )

    assert repeated.status_code == 200, repeated.data
    assert repeated.data["is_archived"] is False

    resident.refresh_from_db()

    assert resident.updated_at == timestamp
    assert revision_count(resident) == revisions_before
    assert audit_count(resident) == audits_before


@pytest.mark.parametrize("value", [True, False, None])
def test_registration_rejects_archive_status(client, definition, value):
    count_before = Resident.objects.count()

    response = client.post(
        RESIDENTS_URL,
        {
            "given_name": "Synthetic",
            "family_name": "Registration Test",
            "birth_date": "2000-06-15",
            "form_definition": str(definition.pk),
            "sex": "Not recorded",
            "civil_status": "Not recorded",
            "residency_classification": "Resident",
            "residency_status": "Not recorded",
            "record_status": "Not recorded",
            "is_archived": value,
        },
        format="json",
    )

    assert response.status_code == 400, response.data
    assert "is_archived" in response.data
    assert Resident.objects.count() == count_before


@pytest.mark.parametrize("value", [True, False, None])
def test_patch_rejects_archive_status(client, resident, value):
    revisions_before = revision_count(resident)
    audits_before = audit_count(resident)

    response = client.patch(
        resident_url(resident),
        {
            "given_name": "Unexpected change",
            "is_archived": value,
        },
        format="json",
    )

    assert response.status_code == 400, response.data
    assert "is_archived" in response.data

    resident.refresh_from_db()

    assert resident.is_archived is False
    assert resident.given_name == "Synthetic"
    assert revision_count(resident) == revisions_before
    assert audit_count(resident) == audits_before


@pytest.mark.parametrize("value", ["true", "false"])
def test_multipart_patch_rejects_archive_status(client, resident, value):
    response = client.patch(
        resident_url(resident),
        {"is_archived": value},
        format="multipart",
    )

    assert response.status_code == 400, response.data
    assert "is_archived" in response.data

    resident.refresh_from_db()
    assert resident.is_archived is False


def test_ordinary_patch_preserves_archived_status(client, resident):
    archived = client.post(
        archive_url(resident),
        {},
        format="json",
    )

    assert archived.status_code == 200, archived.data

    response = client.patch(
        resident_url(resident),
        {"given_name": "Corrected"},
        format="json",
    )

    assert response.status_code == 200, response.data
    assert response.data["is_archived"] is True

    resident.refresh_from_db()

    assert resident.is_archived is True
    assert resident.given_name == "Corrected"


def test_stale_service_instance_preserves_archive_status(client, resident, actor):
    stale = Resident.objects.get(pk=resident.pk)

    archived = client.post(
        archive_url(resident),
        {},
        format="json",
    )

    assert archived.status_code == 200, archived.data
    assert stale.is_archived is False

    updated = save_resident_profile(
        actor=actor,
        instance=stale,
        validated_data={"given_name": "Corrected"},
    )

    assert updated.is_archived is True

    resident.refresh_from_db()

    assert resident.is_archived is True
    assert resident.given_name == "Corrected"


def test_legacy_lifecycle_columns_are_preserved(client, resident):
    before = (
        resident.is_active,
        resident.archived_at,
    )

    archived = client.post(
        archive_url(resident),
        {},
        format="json",
    )

    assert archived.status_code == 200, archived.data

    resident.refresh_from_db()

    assert (
        resident.is_active,
        resident.archived_at,
    ) == before

    restored = client.post(
        restore_url(resident),
        {},
        format="json",
    )

    assert restored.status_code == 200, restored.data

    resident.refresh_from_db()

    assert (
        resident.is_active,
        resident.archived_at,
    ) == before


@pytest.mark.parametrize(
    "operation",
    ["archive", "restore"],
)
@pytest.mark.parametrize(
    "permissions",
    [
        (),
        ("view_resident",),
        ("change_resident",),
    ],
    ids=[
        "no-permissions",
        "view-only",
        "change-only",
    ],
)
def test_lifecycle_requires_view_and_change_permissions(resident, operation, permissions):
    user = get_user_model().objects.create_user(
        username="resident-lifecycle-limited",
        password="synthetic-test-password",
    )

    user.user_permissions.add(
        *Permission.objects.filter(
            content_type__app_label="profiling",
            codename__in=permissions,
        )
    )

    api_client = APIClient()
    api_client.force_authenticate(user=user)

    response = api_client.post(
        f"{resident_url(resident)}{operation}/",
        {},
        format="json",
    )

    assert response.status_code == 403, response.data

    resident.refresh_from_db()
    assert resident.is_archived is False


def test_authorized_non_superuser_can_archive_and_restore(resident):
    user = get_user_model().objects.create_user(
        username="resident-lifecycle-authorized",
        password="synthetic-test-password",
    )

    user.user_permissions.add(
        *Permission.objects.filter(
            content_type__app_label="profiling",
            codename__in=(
                "view_resident",
                "change_resident",
            ),
        )
    )

    api_client = APIClient()
    api_client.force_authenticate(user=user)

    archived = api_client.post(
        archive_url(resident),
        {},
        format="json",
    )

    assert archived.status_code == 200, archived.data
    assert archived.data["is_archived"] is True

    restored = api_client.post(
        restore_url(resident),
        {},
        format="json",
    )

    assert restored.status_code == 200, restored.data
    assert restored.data["is_archived"] is False


@pytest.mark.parametrize(
    "operation",
    ["archive", "restore"],
)
def test_anonymous_lifecycle_request_is_denied(resident, operation):
    response = APIClient().post(
        f"{resident_url(resident)}{operation}/",
        {},
        format="json",
    )

    assert response.status_code in (401, 403)

    resident.refresh_from_db()
    assert resident.is_archived is False


@pytest.mark.parametrize(
    "operation",
    ["archive", "restore"],
)
def test_unknown_resident_returns_not_found(client, operation):
    response = client.post(
        f"{RESIDENTS_URL}{uuid4()}/{operation}/",
        {},
        format="json",
    )

    assert response.status_code == 404


def test_permanent_resident_deletion_remains_disabled(client, resident):
    response = client.delete(resident_url(resident))

    assert response.status_code == 405
    assert Resident.objects.filter(pk=resident.pk).exists()


@pytest.mark.parametrize(
    "operation",
    ["archive", "restore"],
)
def test_lifecycle_rolls_back_when_revision_creation_fails(client, resident, operation):
    if operation == "restore":
        response = client.post(
            archive_url(resident),
            {},
            format="json",
        )

        assert response.status_code == 200, response.data

    resident.refresh_from_db()

    archived_before = resident.is_archived
    timestamp_before = resident.updated_at
    revisions_before = revision_count(resident)
    audits_before = audit_count(resident)

    with patch(
        "profiling.resident_records.ResidentRevision.objects.create",
        side_effect=RuntimeError("Synthetic revision failure"),
    ):
        with pytest.raises(
            RuntimeError,
            match="Synthetic revision failure",
        ):
            client.post(
                f"{resident_url(resident)}{operation}/",
                {},
                format="json",
            )

    resident.refresh_from_db()

    assert resident.is_archived == archived_before
    assert resident.updated_at == timestamp_before
    assert revision_count(resident) == revisions_before
    assert audit_count(resident) == audits_before
