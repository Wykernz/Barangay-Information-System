"""Verify coordinated full-schema DB + private-media backup/recovery (synthetic only).

Creates a disposable loopback-only PostgreSQL cluster and temporary media root.
Never connects to any configured development or production database.
"""

import hashlib
import json
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

from check_backup_recovery import checksum, isolated_environment, verify_checksum  # noqa: E402
from check_media_recovery import inventory, restore_archive  # noqa: E402
from test_backend_isolated import BIN, free_loopback_port, run_tool  # noqa: E402


def _exe(name: str) -> str:
    return str(BIN / (f"{name}.exe" if os.name == "nt" else name))


def _row_count(env: dict[str, str], port: int, database: str, table: str) -> int:
    result = subprocess.run(
        [
            _exe("psql"),
            "-h",
            "127.0.0.1",
            "-p",
            str(port),
            "-U",
            "bims_coord_test",
            "-X",
            "-w",
            "-d",
            database,
            "-v",
            "ON_ERROR_STOP=1",
            "-A",
            "-t",
            "-c",
            f"SELECT COUNT(*) FROM {table};",
        ],
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    if result.returncode != 0:
        raise RuntimeError(f"Row count check failed for {table}.")
    return int(result.stdout.strip())


def main() -> int:
    root = Path(tempfile.mkdtemp(prefix="bims-coord-recovery-")).resolve()
    data = root / "data"
    password_file = root / "initial-password"
    log = root / "postgres.log"
    dump_path = root / "db.dump"
    media_src = root / "private-media-src"
    media_zip = root / "private-media.zip"
    media_dst = root / "private-media-restored"

    password = secrets.token_urlsafe(32)
    password_file.write_text(password, encoding="utf-8")
    port = free_loopback_port()
    if port in (5432, 55432):
        raise RuntimeError("Reserved operational PostgreSQL port selected.")

    pg_env = isolated_environment(password)
    started = False
    try:
        run_tool(
            "initdb",
            "-D",
            str(data),
            "-U",
            "bims_coord_test",
            "--auth=scram-sha-256",
            "--encoding=UTF8",
            "--locale=C",
            "--pwfile",
            str(password_file),
            env=pg_env,
        )
        password_file.unlink(missing_ok=True)
        run_tool(
            "pg_ctl",
            "-D",
            str(data),
            "-l",
            str(log),
            "-o",
            f"-h 127.0.0.1 -p {port} -c unix_socket_directories=",
            "-w",
            "start",
            env=pg_env,
        )
        started = True

        for db_name in ("bims_coord_src", "bims_coord_dst"):
            run_tool(
                "createdb",
                "-h",
                "127.0.0.1",
                "-p",
                str(port),
                "-U",
                "bims_coord_test",
                db_name,
                env=pg_env,
            )

        os.environ.update(
            {
                "DJANGO_SETTINGS_MODULE": "config.settings",
                "DJANGO_SECRET_KEY": secrets.token_urlsafe(48),
                "DJANGO_DEBUG": "false",
                "DJANGO_ENABLE_GIS": "false",
                "POSTGRES_DB": "bims_coord_src",
                "POSTGRES_USER": "bims_coord_test",
                "POSTGRES_PASSWORD": password,
                "POSTGRES_HOST": "127.0.0.1",
                "POSTGRES_PORT": str(port),
                "PRIVATE_MEDIA_ROOT": str(media_src),
            }
        )
        sys.path.insert(0, str(ROOT / "backend"))
        import django

        django.setup()
        from django.core.management import call_command
        from django.db import connections
        from django.utils import timezone

        from accounts.models import User
        from appointments.models import Appointment, AppointmentService
        from audit.models import AuditEvent
        from cases.models import CaseCategory, ComplaintCase
        from households.models import Household, HousingUnit
        from migration_staging.models import ImportBatch, StagingRecord
        from profiling.models import FormDefinition, Resident

        call_command("migrate", interactive=False, verbosity=0)

        actor = User.objects.create_user(
            username="synthetic-coord-actor",
            password=secrets.token_urlsafe(24),
        )
        definition = FormDefinition.objects.create(
            module=FormDefinition.Module.RESIDENTS,
            name="Synthetic Recovery Form",
            version=1,
            status=FormDefinition.Status.ACTIVE,
            created_by=actor,
        )
        Resident.objects.create(
            given_name="Synthetic",
            family_name="Recovery",
            birth_date=date(1993, 2, 14),
            form_definition=definition,
            created_by=actor,
        )
        Household.objects.create(label="Synthetic Recovery HH", created_by=actor)
        HousingUnit.objects.create(label="Synthetic Recovery Unit", created_by=actor)
        service = AppointmentService.objects.create(
            name="Synthetic Recovery Service",
            duration_minutes=15,
            capacity_per_slot=1,
            created_by=actor,
        )
        now = timezone.now()
        Appointment.objects.create(
            service=service,
            visitor_name="Synthetic Visitor",
            scheduled_start=now,
            scheduled_end=now + timedelta(minutes=15),
            status="SCHEDULED",
            created_by=actor,
        )
        category = CaseCategory.objects.create(name="Synthetic Recovery Case Cat", created_by=actor)
        ComplaintCase.objects.create(
            category=category,
            summary="Synthetic recovery case summary",
            complainant_name="Synthetic Complainant",
            status="REGISTERED",
            created_by=actor,
        )
        batch = ImportBatch.objects.create(
            source_label="Synthetic Recovery Batch",
            source_checksum=hashlib.sha256(b"synthetic").hexdigest(),
            total_rows=1,
            valid_rows=1,
            created_by=actor,
        )
        StagingRecord.objects.create(
            batch=batch,
            row_number=1,
            source_row_key="rec-1",
            raw_payload={"given_name": "Synthetic"},
            normalized_payload={"given_name": "Synthetic"},
            validation_status="VALID",
            created_by=actor,
        )
        AuditEvent.objects.create(
            actor=actor,
            action="recovery.synthetic.seed",
            target_type="accounts.user",
            target_id=AuditEvent._meta.get_field("target_id").default
            if False
            else __import__("uuid").UUID(int=actor.pk),
            metadata={},
        )

        tables = (
            "accounts_user",
            "profiling_resident",
            "households_household",
            "households_housingunit",
            "appointments_appointment",
            "cases_complaintcase",
            "migration_staging_importbatch",
            "migration_staging_stagingrecord",
            "audit_auditevent",
        )
        connections.close_all()
        expected_counts = {t: _row_count(pg_env, port, "bims_coord_src", t) for t in tables}

        # Synthetic private media files
        for rel, content in {
            "residents/synthetic-photo.bin": bytes(range(128)),
            "cases/synthetic-evidence.txt": b"Synthetic confidential evidence payload",
        }.items():
            path = media_src / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
        expected_media = inventory(media_src)

        # Backup DB + media
        run_tool(
            "pg_dump",
            "-h",
            "127.0.0.1",
            "-p",
            str(port),
            "-U",
            "bims_coord_test",
            "-Fc",
            "-f",
            str(dump_path),
            "bims_coord_src",
            env=pg_env,
        )
        dump_sha = checksum(dump_path)
        with ZipFile(media_zip, "w", compression=ZIP_DEFLATED) as archive:
            for rel in expected_media:
                archive.write(media_src / rel, rel)
        (root / "manifest.json").write_text(
            json.dumps({"db_sha256": dump_sha, "media": expected_media}, indent=2),
            encoding="utf-8",
        )

        # Verify checksum & tampered rejection
        verify_checksum(dump_path, dump_sha)
        try:
            verify_checksum(dump_path, "0" * 64)
            raise RuntimeError("Tampered checksum was unexpectedly accepted.")
        except RuntimeError as exc:
            if "integrity" not in str(exc).lower():
                raise

        # Restore DB + media
        run_tool(
            "pg_restore",
            "-h",
            "127.0.0.1",
            "-p",
            str(port),
            "-U",
            "bims_coord_test",
            "-d",
            "bims_coord_dst",
            "--exit-on-error",
            str(dump_path),
            env=pg_env,
        )
        restore_archive(media_zip, media_dst)

        restored_counts = {t: _row_count(pg_env, port, "bims_coord_dst", t) for t in tables}
        if restored_counts != expected_counts:
            raise RuntimeError(
                f"Restored row count mismatch: expected={expected_counts}, got={restored_counts}"
            )
        restored_media = inventory(media_dst)
        if restored_media != expected_media:
            raise RuntimeError("Restored private media SHA-256 inventory mismatch.")

        print("PASS: Coordinated full-schema DB + private media synthetic recovery verified.")
        print(f"Verified tables: {len(tables)}; verified media files: {len(restored_media)}.")
        return 0
    finally:
        password_file.unlink(missing_ok=True)
        if started:
            try:
                run_tool("pg_ctl", "-D", str(data), "-m", "fast", "-w", "stop", env=pg_env)
            except RuntimeError:
                print("WARNING: Isolated recovery cluster stop needs review.")
        shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
