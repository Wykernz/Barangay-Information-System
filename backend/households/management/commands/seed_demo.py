"""Generate one fixed synthetic dataset, only in an explicitly pinned local database."""

import json
import os
from datetime import date
from pathlib import Path
from typing import Any, TypeVar
from uuid import NAMESPACE_URL, UUID, uuid5

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import DatabaseError, connection, transaction
from django.db.models import Model, Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError as APIValidationError

from accounts.models import User
from audit.context import current_actor
from audit.services import record_event
from households.models import Family, Household, HousingUnit
from households.services import assign_resident, move_household
from profiling.models import Resident
from profiling.resident_records import save_resident_profile

PREFIX = "SYNTHETIC-DEMO-V1"
Record = TypeVar("Record", bound=Model)
COUNTS = (
    "60 persons (50 residents, 10 non-residents); 15 households; 20 families; "
    "12 unmapped housing units; 50 current memberships; 15 current occupancies"
)
PERMISSIONS = (
    "profiling.add_resident",
    "profiling.view_resident",
    "profiling.add_formdefinition",
    "households.add_household",
    "households.view_household",
    "households.add_family",
    "households.view_family",
    "households.add_housingunit",
    "households.view_housingunit",
    "households.add_householdmembership",
    "households.add_householdoccupancy",
    "households.change_householdoccupancy",
)


def demo_id(kind: str, index: int) -> UUID:
    return uuid5(NAMESPACE_URL, f"bims/{PREFIX}/{kind}/{index}")


def database_identity() -> dict[str, str]:
    """Read server identity; never return passwords or connection URLs."""
    if connection.vendor != "postgresql":
        raise CommandError("Only isolated PostgreSQL databases are eligible.")
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT current_database(), current_user, host(inet_server_addr()), "
            "inet_server_port(), "
            "(SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database()), "
            "current_setting('data_directory'), system_identifier::text "
            "FROM pg_catalog.pg_control_system()"
        )
        row = cursor.fetchone()
    return dict(
        zip(
            ("database", "user", "host", "port", "database_oid", "data_directory", "cluster_id"),
            map(str, row),
            strict=True,
        )
    )


def verify_database(identity_file: str) -> None:
    """Pin both configured destination and the actual PostgreSQL cluster/database."""
    try:
        expected = json.loads(Path(identity_file).read_text(encoding="utf-8"))
        if not isinstance(expected, dict) or expected.get("environment") != "isolated-synthetic":
            raise ValueError
        if os.environ.get("BIMS_ALLOW_SYNTHETIC_DEMO") != "1":
            raise ValueError
        actual = database_identity()
        if set(expected) != {*actual, "environment"}:
            raise ValueError
        if any(
            not isinstance(expected[key], str) or expected[key] != value
            for key, value in actual.items()
        ):
            raise ValueError
        config = connection.settings_dict
        if config["HOST"] != actual["host"] or actual["host"] not in ("127.0.0.1", "::1"):
            raise ValueError
        if (
            str(config["PORT"]) != actual["port"]
            or config["NAME"] != actual["database"]
            or config["USER"] != actual["user"]
        ):
            raise ValueError
        if actual["database"] == "bis_gis_test":
            if actual["port"] != "55432":
                raise ValueError
        elif actual["database"] == "test_bims_test_base":
            # The existing isolated runner chooses a fresh non-operational port.
            if actual["port"] in ("5432", "55432"):
                raise ValueError
        else:
            raise ValueError
        if not Path(actual["data_directory"]).is_absolute():
            raise ValueError
    except (OSError, ValueError, TypeError, DatabaseError) as error:
        raise CommandError(
            "Database isolation/identity verification failed; no seed writes."
        ) from error


def checked_create(model: type[Record], **attributes: Any) -> Record:
    instance = model(**attributes)
    instance.full_clean()
    # Deterministic IDs must never turn a concurrent collision into an UPDATE.
    instance.save(force_insert=True)
    return instance


def reject_existing_demo() -> None:
    """Reject complete, partial, renamed, or conflicting demo rows; never repair them."""
    for model, field, kind, count in (
        (Resident, "given_name", "person", 60),
        (Household, "label", "household", 15),
        (HousingUnit, "label", "housing", 12),
        (Family, "label", "family", 20),
    ):
        if model.objects.filter(
            Q(**{f"{field}__istartswith": PREFIX})
            | Q(pk__in=[demo_id(kind, i) for i in range(count)])
        ).exists():
            raise CommandError("Existing or conflicting demo records found; nothing changed.")


def generate_demo(actor: User) -> None:
    """Use domain services and normal saves so revisions and audit signals are retained."""
    today = timezone.localdate()
    housing = [
        checked_create(
            HousingUnit,
            id=demo_id("housing", i),
            created_by=actor,
            label=f"{PREFIX} Property {i + 1:02}",
            property_type=("PRIVATE_HOME", "RENTAL_PROPERTY", "BOARDING_HOUSE", "OTHER")[i % 4],
        )
        for i in range(12)
    ]
    households = []
    families = []
    for i in range(15):
        household = checked_create(
            Household,
            id=demo_id("household", i),
            created_by=actor,
            label=f"{PREFIX} Household {i + 1:02}",
            established_on=today,
            water_source=("LEVEL_I", "LEVEL_II", "LEVEL_III")[i % 3],
            sanitation_type=("FLUSH_SEPTIC", "CLOSED_PIT", "OPEN_PIT", "OTHER", "NONE")[i % 5],
        )
        households.append(household)
        # No household API call: explicitly create its initial family exactly once.
        initial = checked_create(
            Family,
            id=demo_id("family", i),
            created_by=actor,
            household=household,
            label=f"{PREFIX} Family 1",
        )
        group = [initial]
        if i < 5:
            group.append(
                checked_create(
                    Family,
                    id=demo_id("family", 15 + i),
                    created_by=actor,
                    household=household,
                    label=f"{PREFIX} Family 2",
                )
            )
        families.append(group)
        _, occupancy = move_household(
            actor=actor,
            household=household,
            housing_unit=housing[i % 12],
            effective_date=today,
        )
        occupancy.full_clean()
    for i in range(60):
        resident = save_resident_profile(
            actor=actor,
            validated_data={
                "id": demo_id("person", i),
                "given_name": f"{PREFIX} Person {i + 1:02}",
                "family_name": "Fictional",
                "birth_date": date(today.year - (2 + i * 7 % 85), i % 12 + 1, i % 28 + 1),
                "sex": ("Female", "Male", "Not recorded")[i % 3],
                "civil_status": ("Single", "Married", "Widowed", "Separated", "Other")[i % 5],
                "residency_classification": "RESIDENT" if i < 50 else "NON_RESIDENT",
                "residency_status": ("Permanent resident", "Renter", "Boarder", "Other")[i % 4],
                "record_status": "Active",
            },
        )
        resident.full_clean()
        if i < 50:
            household_index = i % 15
            group = families[household_index]
            membership = assign_resident(
                actor=actor,
                resident=resident,
                household=households[household_index],
                family=group[(i // 15) % len(group)],
                relationship="",
                occupancy_type=("FAMILY_MEMBER", "RENTER", "BOARDER")[i % 3],
                effective_date=today,
                is_head=False,
            )
            membership.full_clean()
    record_event(
        action="demo.seed.complete",
        target=households[0],
        actor=actor,
        metadata={
            "dataset": PREFIX,
            "persons": 60,
            "households": 15,
            "families": 20,
            "housing_units": 12,
        },
    )


class Command(BaseCommand):
    help = "Validate/generate one synthetic dataset; rolls back unless --apply is supplied."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--identity-file", required=True)
        parser.add_argument("--actor-id", required=True, type=int)
        parser.add_argument("--apply", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        token = None
        try:
            with transaction.atomic():
                verify_database(options["identity_file"])
                # Serialize all invocations, including dry runs, before conflict checks.
                with connection.cursor() as cursor:
                    cursor.execute("SELECT pg_advisory_xact_lock(716232901)")
                actor = get_user_model().objects.get(pk=options["actor_id"])
                if not actor.is_active or not actor.has_perms(PERMISSIONS):
                    raise CommandError(
                        "Select an active actor with all required demo capabilities."
                    )
                token = current_actor.set(actor)
                reject_existing_demo()
                generate_demo(actor)
                if not options["apply"]:
                    transaction.set_rollback(True)
        except CommandError:
            raise
        except (
            DatabaseError,
            ValidationError,
            APIValidationError,
            get_user_model().DoesNotExist,
        ) as error:
            raise CommandError("Demo generation failed; all seed writes rolled back.") from error
        finally:
            if token is not None:
                current_actor.reset(token)
        mode = "APPLIED" if options["apply"] else "DRY RUN (rolled back)"
        self.stdout.write(f"{mode}: {COUNTS}.")
