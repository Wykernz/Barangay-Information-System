
"""Verify PostgreSQL backup and recovery using synthetic data only.

Never connects to the application's configured database.
Creates a disposable, loopback-only PostgreSQL cluster.
"""

import argparse
import hashlib
import os
import secrets
import subprocess
import uuid
from pathlib import Path

from test_backend_isolated import BIN, free_loopback_port, run_tool


def checksum(path: Path) -> str:
    digest = hashlib.sha256()

    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)

    return digest.hexdigest()


def verify_checksum(path: Path, expected: str) -> None:
    if not secrets.compare_digest(checksum(path), expected):
        raise RuntimeError("Backup integrity verification failed.")


def isolated_environment(password: str) -> dict[str, str]:
    environment = {
        key: value
        for key, value in os.environ.items()
        if not key.upper().startswith("PG")
    }

    environment["PGPASSWORD"] = password

    return environment


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--postgis",
        action="store_true",
        help="Include synthetic spatial recovery checks.",
    )
    arguments = parser.parse_args()
    # Store synthetic recovery artifacts outside the Git repository.
    root = (
        Path.home()
        / "AppData"
        / "Local"
        / "BIMS-Recovery-Tests"
        / uuid.uuid4().hex
    ).resolve()

    root.mkdir(parents=True, exist_ok=False)

    data = root / "data"
    password_file = root / "initial-password"
    archive = root / "synthetic-backup.dump"
    manifest = root / "synthetic-backup.sha256"
    log = root / "postgres.log"

    password = secrets.token_urlsafe(32)
    password_file.write_text(password, encoding="utf-8")

    port = free_loopback_port()
    environment = isolated_environment(password)

    started = False

    connection = (
        "-h", "127.0.0.1",
        "-p", str(port),
        "-U", "bims_recovery_test",
    )

    def execute_sql(database: str, statement: str) -> str:
        result = subprocess.run(
            [
                str(BIN / "psql.exe"),
                *connection,
                "-X",
                "-w",
                "-d", database,
                "-v", "ON_ERROR_STOP=1",
                "-A",
                "-t",
                "-c", statement,
            ],
            env=environment,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )

        if result.returncode != 0:
            raise RuntimeError("Synthetic SQL operation failed.")

        return result.stdout.strip()

    try:
        run_tool(
            "initdb",
            "-D", str(data),
            "-U", "bims_recovery_test",
            "--auth=scram-sha-256",
            "--encoding=UTF8",
            "--locale=C",
            "--pwfile", str(password_file),
            env=environment,
        )

        password_file.unlink(missing_ok=True)

        run_tool(
            "pg_ctl",
            "-D", str(data),
            "-l", str(log),
            "-o", f"-h 127.0.0.1 -p {port}",
            "-w", "start",
            env=environment,
        )

        started = True

        actual_directory = Path(
            execute_sql("postgres", "SHOW data_directory;")
        ).resolve()

        if actual_directory != data.resolve():
            raise RuntimeError("Unexpected database cluster.")

        print("PASS: isolated database identity verified")

        source = "bims_synthetic_source"
        target = "bims_synthetic_restored"

        for database in (source, target):
            run_tool(
                "createdb",
                *connection,
                "-w",
                database,
                env=environment,
            )

        execute_sql(
            source,
            """
            CREATE TABLE recovery_probe (
                id integer PRIMARY KEY,
                reference text NOT NULL UNIQUE,
                revision integer NOT NULL CHECK (revision > 0)
            );

            INSERT INTO recovery_probe VALUES
                (1, 'SYNTHETIC-A', 1),
                (2, 'SYNTHETIC-B', 2),
                (3, 'SYNTHETIC-C', 3);
            """,
        )

        if arguments.postgis:
            execute_sql(
                source,
                """
                CREATE EXTENSION postgis;

                CREATE TABLE spatial_recovery_probe (
                    id integer PRIMARY KEY,
                    location geometry(Point, 4326) NOT NULL
                );

                INSERT INTO spatial_recovery_probe VALUES
                    (1, ST_SetSRID(ST_MakePoint(0, 0), 4326)),
                    (2, ST_SetSRID(ST_MakePoint(1, 1), 4326));

                CREATE INDEX spatial_recovery_probe_gix
                    ON spatial_recovery_probe
                    USING GIST (location);
                """,
            )

            spatial_query = """
                SELECT
                    id,
                    ST_SRID(location),
                    ST_AsText(location),
                    ST_IsValid(location)
                FROM spatial_recovery_probe
                ORDER BY id;
            """

            expected_spatial = execute_sql(
                source,
                spatial_query,
            )

            print("PASS: synthetic PostGIS records created")

        query = """
            SELECT id, reference, revision
            FROM recovery_probe
            ORDER BY id;
        """

        expected = execute_sql(source, query)

        run_tool(
            "pg_dump",
            *connection,
            "-w",
            "--format=custom",
            "--no-owner",
            "--no-privileges",
            "--file", str(archive),
            source,
            env=environment,
        )

        digest = checksum(archive)
        manifest.write_text(digest + "\n", encoding="ascii")

        verify_checksum(
            archive,
            manifest.read_text(encoding="ascii").strip(),
        )

        print("PASS: backup created and SHA-256 verified")

        run_tool(
            "pg_restore",
            *connection,
            "-w",
            "--exit-on-error",
            "--single-transaction",
            "--no-owner",
            "--no-privileges",
            "--dbname", target,
            str(archive),
            env=environment,
        )

        recovered = execute_sql(target, query)

        if recovered != expected:
            raise RuntimeError("Recovered records do not match.")

        print("PASS: recovered records match source records")

        if arguments.postgis:
            recovered_spatial = execute_sql(
                target,
                spatial_query,
            )

            if recovered_spatial != expected_spatial:
                raise RuntimeError("Spatial recovery mismatch.")

            print("PASS: spatial coordinates and SRID preserved")

            spatial_count = execute_sql(
                target,
                """
                SELECT COUNT(*)
                FROM spatial_recovery_probe
                WHERE ST_Intersects(
                    location,
                    ST_MakeEnvelope(-0.5, -0.5, 0.5, 0.5, 4326)
                );
                """,
            )

            if spatial_count != "1":
                raise RuntimeError("Restored spatial query failed.")

            print("PASS: restored spatial query works")

            index_count = execute_sql(
                target,
                """
                SELECT COUNT(*)
                FROM pg_indexes
                WHERE schemaname = 'public'
                  AND tablename = 'spatial_recovery_probe'
                  AND indexname = 'spatial_recovery_probe_gix'
                  AND indexdef ILIKE '%USING gist%';
                """,
            )

            if index_count != "1":
                raise RuntimeError("Spatial index was not restored.")

            print("PASS: spatial index restored")

        # Verify that restored database constraints still work.
        try:
            execute_sql(
                target,
                """
                INSERT INTO recovery_probe VALUES
                    (1, 'SYNTHETIC-DUPLICATE', 1);
                """,
            )
        except RuntimeError:
            pass
        else:
            raise RuntimeError("Restored primary key was not enforced.")

        if execute_sql(target, query) != expected:
            raise RuntimeError("Constraint verification changed records.")

        print("PASS: restored primary key protection")

        # Verify that a corrupted archive cannot pass integrity checking.
        corrupted = root / "corrupted-test.dump"
        corrupted.write_bytes(archive.read_bytes() + b"CORRUPTED")

        try:
            verify_checksum(corrupted, digest)
        except RuntimeError:
            print("PASS: corrupted backup rejected")
        else:
            raise RuntimeError("Corrupted backup was accepted.")

        corrupted.unlink()

    finally:
        password_file.unlink(missing_ok=True)

        if started:
            run_tool(
                "pg_ctl",
                "-D", str(data),
                "-m", "fast",
                "-w", "stop",
                env=environment,
            )

            print("PASS: isolated PostgreSQL cluster stopped")

    print("PASS: synthetic backup and recovery acceptance")
    print("Synthetic artifacts retained outside the repository.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
