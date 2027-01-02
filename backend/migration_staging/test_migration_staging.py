from datetime import date
from unittest.mock import patch

import pytest
from django.contrib.auth.models import Group, Permission
from rest_framework.test import APIClient

from audit.models import AuditEvent
from migration_staging.models import DataQualityIssue, ImportBatch, StagingRecord
from profiling.models import FormDefinition, Resident, ResidentRevision

pytestmark = pytest.mark.django_db

BATCHES_URL = "/api/v1/migration-batches/"


@pytest.fixture
def admin_user(django_user_model):
    return django_user_model.objects.create_superuser(
        username="synthetic-migration-admin",
        password="LongSyntheticTestPassword123",
    )


@pytest.fixture
def admin_client(admin_user):
    client = APIClient()
    client.force_authenticate(user=admin_user)
    return client


@pytest.fixture
def existing_resident(admin_user):
    definition = FormDefinition.objects.create(
        module=FormDefinition.Module.RESIDENTS,
        name="Synthetic Migration Def",
        version=1,
        status=FormDefinition.Status.ACTIVE,
        created_by=admin_user,
    )
    return Resident.objects.create(
        given_name="Maria",
        family_name="Reyes",
        birth_date=date(1995, 4, 12),
        form_definition=definition,
        created_by=admin_user,
    )


def test_stage_valid_invalid_and_duplicate_rows_without_touching_canonical(
    admin_client, existing_resident
):
    before_residents = Resident.objects.count()
    response = admin_client.post(
        BATCHES_URL,
        {
            "source_label": "Synthetic Legacy Sheet",
            "rows": [
                {
                    "source_row_key": "r-1",
                    "given_name": "Elena",
                    "family_name": "Santos",
                    "birth_date": "1992-08-15",
                    "sex": "Female",
                },
                {
                    "source_row_key": "r-2",
                    "given_name": "Maria",
                    "family_name": "Reyes",
                    "birth_date": "1995-04-12",
                },
                {
                    "source_row_key": "r-3",
                    "given_name": "MissingDate",
                    "family_name": "Row",
                },
            ],
        },
        format="json",
    )
    assert response.status_code == 201, response.data
    assert Resident.objects.count() == before_residents

    batch = ImportBatch.objects.get(pk=response.data["id"])
    assert batch.total_rows == 3
    assert batch.valid_rows == 2
    assert batch.invalid_rows == 1
    assert batch.status == "STAGED"
    assert len(batch.source_checksum) == 64

    dup_row = StagingRecord.objects.get(batch=batch, source_row_key="r-2")
    assert dup_row.validation_status == "VALID"
    assert dup_row.duplicate_candidates[0]["id"] == str(existing_resident.pk)
    assert DataQualityIssue.objects.filter(
        staging_record=dup_row, rule_code="DUPLICATE_CANDIDATE", severity="WARNING"
    ).exists()

    invalid_row = StagingRecord.objects.get(batch=batch, source_row_key="r-3")
    assert invalid_row.validation_status == "INVALID"
    assert DataQualityIssue.objects.filter(
        staging_record=invalid_row, rule_code="MISSING_BIRTH_DATE", severity="ERROR"
    ).exists()

    audit = AuditEvent.objects.get(action="migration.batch.staged", target_id=batch.pk)
    assert "Elena" not in str(audit.metadata)
    assert "Maria" not in str(audit.metadata)


def test_review_and_idempotent_transactional_promotion(admin_client, existing_resident):
    stage = admin_client.post(
        BATCHES_URL,
        {
            "source_label": "Synthetic Reconcile Batch",
            "rows": [
                {
                    "source_row_key": "k-new",
                    "given_name": "Lito",
                    "family_name": "Cruz",
                    "birth_date": "1989-11-02",
                    "sex": "Male",
                },
                {
                    "source_row_key": "k-dup",
                    "given_name": "Maria",
                    "family_name": "Reyes",
                    "birth_date": "1995-04-12",
                },
                {
                    "source_row_key": "k-bad",
                    "given_name": "NoBirth",
                    "family_name": "Person",
                },
            ],
        },
        format="json",
    )
    assert stage.status_code == 201
    batch_id = stage.data["id"]
    records = {row["source_row_key"]: row for row in stage.data["records"]}

    # Cannot promote while rows are PENDING.
    assert admin_client.post(f"{BATCHES_URL}{batch_id}/promote/").status_code == 409

    # Invalid row cannot be APPROVED_NEW.
    bad_review = admin_client.post(
        f"{BATCHES_URL}{batch_id}/records/{records['k-bad']['id']}/review/",
        {"decision": "APPROVED_NEW", "note": "Should fail"},
        format="json",
    )
    assert bad_review.status_code == 409

    assert (
        admin_client.post(
            f"{BATCHES_URL}{batch_id}/records/{records['k-new']['id']}/review/",
            {"decision": "APPROVED_NEW", "note": "Verified new synthetic record"},
            format="json",
        ).status_code
        == 200
    )
    assert (
        admin_client.post(
            f"{BATCHES_URL}{batch_id}/records/{records['k-dup']['id']}/review/",
            {"decision": "SKIPPED_DUPLICATE", "note": "Matches existing resident"},
            format="json",
        ).status_code
        == 200
    )
    assert (
        admin_client.post(
            f"{BATCHES_URL}{batch_id}/records/{records['k-bad']['id']}/review/",
            {"decision": "REJECTED", "note": "Missing birthdate"},
            format="json",
        ).status_code
        == 200
    )

    residents_before = Resident.objects.count()
    revisions_before = ResidentRevision.objects.count()

    promoted = admin_client.post(f"{BATCHES_URL}{batch_id}/promote/")
    assert promoted.status_code == 200, promoted.data
    assert promoted.data["promoted_rows"] == 1
    assert promoted.data["already_promoted"] is False
    assert Resident.objects.count() == residents_before + 1
    assert ResidentRevision.objects.count() == revisions_before + 1

    new_row = StagingRecord.objects.get(pk=records["k-new"]["id"])
    assert new_row.reconciliation_status == "PROMOTED"
    assert new_row.promoted_resident is not None

    # Repeat promotion is idempotent and creates zero duplicates.
    replay = admin_client.post(f"{BATCHES_URL}{batch_id}/promote/")
    assert replay.status_code == 200
    assert replay.data["promoted_rows"] == 0
    assert replay.data["already_promoted"] is True
    assert Resident.objects.count() == residents_before + 1


def test_promotion_rolls_back_atomically_on_failure(admin_client):
    stage = admin_client.post(
        BATCHES_URL,
        {
            "source_label": "Synthetic Rollback Batch",
            "rows": [
                {
                    "source_row_key": "rb-1",
                    "given_name": "First",
                    "family_name": "Rollback",
                    "birth_date": "1990-01-01",
                },
                {
                    "source_row_key": "rb-2",
                    "given_name": "Second",
                    "family_name": "Rollback",
                    "birth_date": "1991-01-01",
                },
            ],
        },
        format="json",
    )
    batch_id = stage.data["id"]
    for row in stage.data["records"]:
        assert (
            admin_client.post(
                f"{BATCHES_URL}{batch_id}/records/{row['id']}/review/",
                {"decision": "APPROVED_NEW"},
                format="json",
            ).status_code
            == 200
        )

    before_count = Resident.objects.count()
    with patch(
        "migration_staging.services.save_resident_profile",
        side_effect=RuntimeError("synthetic promotion failure"),
    ):
        with pytest.raises(RuntimeError, match="synthetic promotion failure"):
            admin_client.post(f"{BATCHES_URL}{batch_id}/promote/")

    assert Resident.objects.count() == before_count
    assert ImportBatch.objects.get(pk=batch_id).status == "STAGED"


def test_migration_permissions_and_no_hard_delete(django_user_model, admin_client):
    # Anonymous denied.
    assert APIClient().get(BATCHES_URL).status_code == 403

    # Health-only denied by isolation middleware.
    health_user = django_user_model.objects.create_user(username="synthetic-mig-health")
    health_group, _ = Group.objects.get_or_create(name="Healthcare Administrators")
    health_user.groups.add(health_group)
    health_client = APIClient()
    health_client.force_authenticate(user=health_user)
    assert health_client.get(BATCHES_URL).status_code == 403

    # Batch manager without profiling.add_resident cannot promote.
    stage = admin_client.post(
        BATCHES_URL,
        {
            "source_label": "Synthetic Perm Batch",
            "rows": [
                {
                    "source_row_key": "p-1",
                    "given_name": "Perm",
                    "family_name": "Check",
                    "birth_date": "1994-05-05",
                }
            ],
        },
        format="json",
    )
    batch_id = stage.data["id"]
    # Hard delete blocked.
    assert admin_client.delete(f"{BATCHES_URL}{batch_id}/").status_code == 405

    limited = django_user_model.objects.create_user(username="synthetic-mig-limited")
    limited.user_permissions.add(
        *Permission.objects.filter(codename__in=("view_importbatch", "change_importbatch"))
    )
    limited_client = APIClient()
    limited_client.force_authenticate(user=limited)
    assert limited_client.post(f"{BATCHES_URL}{batch_id}/promote/").status_code == 403
