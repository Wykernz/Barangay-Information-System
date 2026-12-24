"""Seed acceptance uses only the native runner's disposable PostgreSQL database."""

import json
from io import StringIO
from unittest.mock import patch
from uuid import uuid4

import pytest
from django.contrib.auth.models import Permission
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import connection
from django.db.models import Count, F

from accounts.models import User
from audit.context import current_actor
from audit.models import AuditEvent
from households.management.commands import seed_demo
from households.models import (
    Family,
    Household,
    HouseholdMembership,
    HouseholdOccupancy,
    HousingUnit,
)
from profiling.models import FormDefinition, Resident, ResidentRevision

pytestmark = pytest.mark.django_db


@pytest.fixture
def seed_options(tmp_path, monkeypatch):
    # Never bless an arbitrary developer/demo database for these tests.
    if connection.settings_dict["NAME"] != "test_bims_test_base":
        pytest.skip("Requires the fresh isolated native runner test database.")
    identity = seed_demo.database_identity()
    assert identity["port"] not in ("5432", "55432")
    path = tmp_path / "identity.json"
    path.write_text(json.dumps({**identity, "environment": "isolated-synthetic"}))
    monkeypatch.setenv("BIMS_ALLOW_SYNTHETIC_DEMO", "1")
    actor = User.objects.create_user(username="synthetic-seed-authorized-actor")
    actor.user_permissions.set(
        [
            Permission.objects.get(
                content_type__app_label=permission.split(".")[0], codename=permission.split(".")[1]
            )
            for permission in seed_demo.PERMISSIONS
        ]
    )
    return {"actor_id": actor.pk, "identity_file": str(path)}


def invoke(options, *, apply=False):
    output = StringIO()
    call_command("seed_demo", **options, apply=apply, stdout=output)
    return output.getvalue()


def totals():
    return tuple(
        model.objects.count()
        for model in (
            Resident,
            ResidentRevision,
            Household,
            Family,
            HousingUnit,
            HouseholdMembership,
            HouseholdOccupancy,
            FormDefinition,
            AuditEvent,
        )
    )


@pytest.mark.parametrize("existing_audit", [False, True])
def test_exact_dataset_relationships_revisions_and_audit(seed_options, existing_audit):
    if existing_audit:
        unrelated_actor = User.objects.create_user(
            username="synthetic-unrelated-audit-actor",
        )
        AuditEvent.objects.create(
            actor=unrelated_actor,
            action="synthetic.unrelated.audit",
            target_type="accounts.user",
            target_id=uuid4(),
            metadata={"purpose": "audit preservation acceptance"},
        )

    # Committed concurrency tests intentionally retain synthetic audit history.
    # Verify this operation's new events and preserve all existing history.
    audit_before = {event["id"]: event for event in AuditEvent.objects.values()}

    output = invoke(seed_options, apply=True)
    assert "APPLIED" in output and "60 persons" in output
    assert totals()[:7] == (60, 60, 15, 20, 12, 50, 15)
    assert Resident.objects.filter(residency_classification="RESIDENT").count() == 50
    assert Resident.objects.filter(residency_classification="NON_RESIDENT").count() == 10
    assert not HouseholdMembership.objects.exclude(family__household_id=F("household_id")).exists()
    assert not HouseholdMembership.objects.exclude(
        resident__residency_classification="RESIDENT"
    ).exists()
    assert not HouseholdMembership.objects.filter(valid_to__isnull=False).exists()
    assert not HouseholdOccupancy.objects.filter(valid_to__isnull=False).exists()
    assert HouseholdMembership.objects.values("resident_id").distinct().count() == 50
    assert HouseholdOccupancy.objects.values("household_id").distinct().count() == 15
    assert HousingUnit.objects.annotate(n=Count("occupancies")).filter(n__gt=1).count() == 3
    assert Household.objects.annotate(n=Count("families")).filter(n=2).count() == 5
    assert Family.objects.annotate(n=Count("memberships")).filter(n=0).count() == 0
    assert not HouseholdMembership.objects.filter(is_head=True).exists()
    assert ResidentRevision.objects.filter(changed_by_id=seed_options["actor_id"]).count() == 60
    audit_after = {event["id"]: event for event in AuditEvent.objects.values()}

    # No existing audit event may be removed or modified.
    assert audit_before.keys() <= audit_after.keys()
    assert all(audit_after[event_id] == event for event_id, event in audit_before.items())

    # Every newly created event must belong to the authorized seed actor.
    new_events = [event for event_id, event in audit_after.items() if event_id not in audit_before]

    assert new_events
    assert all(event["actor_id"] == seed_options["actor_id"] for event in new_events)
    assert sum(event["action"] == "demo.seed.complete" for event in new_events) == 1
    assert current_actor.get() is None
    for resident in Resident.objects.all():
        assert resident.verification_status == "UNVERIFIED"
        assert resident.verified_at is None and resident.verified_by_id is None
        assert not resident.photo and not resident.contact_number and not resident.email
        assert resident.revisions.get().snapshot["birth_date"] == resident.birth_date.isoformat()
        resident.full_clean()
    from gis.models import HousingLocation

    assert HousingLocation.objects.count() == 0
    for model, field in (
        (Resident, "sex"),
        (Resident, "civil_status"),
        (Resident, "residency_status"),
        (Household, "water_source"),
        (Household, "sanitation_type"),
        (HousingUnit, "property_type"),
    ):
        assert model.objects.values(field).distinct().count() > 1


def test_default_dry_run_rolls_back_everything(seed_options):
    before = totals()
    output = invoke(seed_options)
    assert "DRY RUN (rolled back)" in output
    assert totals() == before
    assert current_actor.get() is None
    # A real apply after rollback is still possible.
    invoke(seed_options, apply=True)
    assert Resident.objects.count() == 60


def test_duplicate_execution_rejected_even_after_label_rename(seed_options):
    invoke(seed_options, apply=True)
    Resident.objects.update(given_name="Renamed synthetic person")
    before = totals()
    with pytest.raises(CommandError, match="conflicting demo"):
        invoke(seed_options, apply=True)
    assert totals() == before


@pytest.mark.parametrize(
    "model,attributes",
    [
        (Household, {"label": seed_demo.PREFIX + " conflicting household"}),
        (HousingUnit, {"label": seed_demo.PREFIX.lower() + " conflicting property"}),
    ],
)
def test_partial_conflicting_namespace_stops_without_changes(seed_options, model, attributes):
    model.objects.create(**attributes)
    before = totals()
    with pytest.raises(CommandError, match="conflicting demo"):
        invoke(seed_options, apply=True)
    assert totals() == before


def test_failure_rolls_back_profiles_relationships_contract_and_audit(seed_options):
    before = totals()
    original = seed_demo.assign_resident
    calls = 0

    def fail_after_first_member(**kwargs):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError("synthetic injected failure")
        return original(**kwargs)

    with patch.object(seed_demo, "assign_resident", side_effect=fail_after_first_member):
        with pytest.raises(RuntimeError, match="injected failure"):
            invoke(seed_options, apply=True)
    assert totals() == before
    assert current_actor.get() is None


@pytest.mark.parametrize(
    "key",
    [
        "database",
        "user",
        "host",
        "port",
        "database_oid",
        "cluster_id",
        "data_directory",
        "environment",
    ],
)
def test_mismatched_identity_rejected_before_writes(seed_options, key):
    path = seed_demo.Path(seed_options["identity_file"])
    identity = json.loads(path.read_text())
    identity[key] = "incorrect"
    path.write_text(json.dumps(identity))
    before = totals()
    with pytest.raises(CommandError, match="identity verification failed"):
        invoke(seed_options, apply=True)
    assert totals() == before


def test_operator_opt_in_required(seed_options, monkeypatch):
    monkeypatch.delenv("BIMS_ALLOW_SYNTHETIC_DEMO")
    with pytest.raises(CommandError, match="identity verification failed"):
        invoke(seed_options, apply=True)
    assert Resident.objects.count() == 0


@pytest.mark.parametrize("payload", ["not-json", "[]", "{}"])
def test_unidentified_manifest_rejected(seed_options, payload):
    path = seed_demo.Path(seed_options["identity_file"])
    path.write_text(payload)
    before = totals()
    with pytest.raises(CommandError, match="identity verification failed"):
        invoke(seed_options, apply=True)
    assert totals() == before


def test_configured_connection_must_match_actual_server(seed_options, monkeypatch):
    monkeypatch.setitem(connection.settings_dict, "HOST", "192.0.2.1")
    with pytest.raises(CommandError, match="identity verification failed"):
        invoke(seed_options, apply=True)
    assert Resident.objects.count() == 0


def test_non_loopback_identity_rejected_even_when_pinned(seed_options, monkeypatch):
    identity = seed_demo.database_identity()
    identity["host"] = "192.0.2.1"
    path = seed_demo.Path(seed_options["identity_file"])
    path.write_text(json.dumps({**identity, "environment": "isolated-synthetic"}))
    monkeypatch.setitem(connection.settings_dict, "HOST", identity["host"])
    monkeypatch.setattr(seed_demo, "database_identity", lambda: identity)
    with pytest.raises(CommandError, match="identity verification failed"):
        invoke(seed_options, apply=True)


def test_incompatible_base_contract_rolls_back_without_overwrite(seed_options):
    contract = FormDefinition.objects.create(
        module="residents",
        name="Payahan resident base fields",
        version=1,
        status="draft",
    )
    before = totals()
    with pytest.raises(CommandError, match="all seed writes rolled back"):
        invoke(seed_options, apply=True)
    assert totals() == before
    contract.refresh_from_db()
    assert contract.status == "draft"


def test_unknown_or_production_database_rejected_even_when_manifest_matches(
    seed_options,
    monkeypatch,
):
    identity = seed_demo.database_identity()
    identity["database"] = "bims_production"
    path = seed_demo.Path(seed_options["identity_file"])
    path.write_text(json.dumps({**identity, "environment": "isolated-synthetic"}))
    monkeypatch.setitem(connection.settings_dict, "NAME", "bims_production")
    monkeypatch.setattr(seed_demo, "database_identity", lambda: identity)
    with pytest.raises(CommandError, match="identity verification failed"):
        invoke(seed_options, apply=True)


@pytest.mark.parametrize("mode", ["missing", "inactive", "unprivileged"])
def test_explicit_authorized_actor_required(seed_options, mode):
    actor = User.objects.get(pk=seed_options["actor_id"])
    if mode == "missing":
        seed_options["actor_id"] = actor.pk + 10000
    elif mode == "inactive":
        actor.is_active = False
        actor.save()
    else:
        actor.user_permissions.clear()
    before = totals()
    with pytest.raises(CommandError):
        invoke(seed_options, apply=True)
    assert totals() == before


def test_existing_records_and_base_contract_preserved(seed_options):
    from profiling.resident_records import save_resident_profile

    actor = User.objects.get(pk=seed_options["actor_id"])
    existing = save_resident_profile(
        actor=actor,
        validated_data={
            "given_name": "Unrelated synthetic",
            "family_name": "Preserved",
        },
    )
    snapshot = ResidentRevision.objects.get(resident=existing).snapshot
    household = Household.objects.create(label="Unrelated synthetic household")
    family = Family.objects.create(household=household, label="Existing family")
    property_record = HousingUnit.objects.create(label="Unrelated synthetic housing")
    before = totals()
    invoke(seed_options, apply=True)
    assert totals()[:7] == tuple(a + b for a, b in zip(before[:7], (60, 60, 15, 20, 12, 50, 15)))
    existing.refresh_from_db()
    assert existing.given_name == "Unrelated synthetic"
    assert existing.revisions.get().snapshot == snapshot
    assert Family.objects.get(pk=family.pk).household_id == household.pk
    assert HousingUnit.objects.get(pk=property_record.pk).label == "Unrelated synthetic housing"
    assert FormDefinition.objects.count() == before[7]
