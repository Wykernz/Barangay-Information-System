"""Run synthetic backend tests in a fresh, loopback-only PostgreSQL cluster."""

import os
import runpy
import secrets
import shutil
import socket
import subprocess
import sys
import uuid
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
CLUSTERS = ROOT / ".local" / "test-clusters"
BIN = Path(os.environ.get("POSTGRES_BIN", r"C:\Program Files\PostgreSQL\18\bin"))


def run_tool(name: str, *arguments: str, env: dict[str, str] | None = None) -> None:
    executable = BIN / (f"{name}.exe" if os.name == "nt" else name)
    if not executable.is_file():
        raise RuntimeError(f"PostgreSQL tool unavailable: {name}")
    # PostgreSQL's child processes can inherit pg_ctl's captured pipes and
    # keep subprocess.run waiting for EOF after pg_ctl itself has exited.
    capture = name != "pg_ctl"
    result = subprocess.run(
        [str(executable), *arguments],
        env=env,
        stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
        stderr=subprocess.PIPE if capture else subprocess.DEVNULL,
        text=True,
        check=False,
        timeout=120,
    )
    if result.returncode:
        detail = "\n".join((result.stderr or "").splitlines()[-3:])
        raise RuntimeError(f"{name} failed: {detail}")


def free_loopback_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def configure_schema_redis(location: Path):
    """Ensure standalone --schema mode has an isolated non-6379 Redis URL.

    Never disables SEC-01 checks (E901/E902/E903) or logs credentials.
    Returns the owned DisposableRedis instance (to stop on exit) or None.
    """
    existing = os.environ.get("BIMS_RATE_LIMIT_REDIS_URL")
    if existing:
        parsed = urlsplit(existing)
        if parsed.port in (None, 6379):
            raise RuntimeError(
                "Reserved operational Redis port 6379 cannot be used for "
                "isolated schema acceptance."
            )
        return None
    if not shutil.which("redis-server"):
        raise RuntimeError(
            "Standalone --schema mode requires redis-server on PATH or an isolated non-6379 "
            "BIMS_RATE_LIMIT_REDIS_URL; SEC-01 checks E901/E902/E903 remain enforced."
        )
    from common.test_rate_limits_redis import DisposableRedis

    redis_dir = location / "redis"
    redis_dir.mkdir(parents=True, exist_ok=True)
    server = DisposableRedis(redis_dir)
    os.environ["BIMS_RATE_LIMIT_REDIS_URL"] = server.url
    print("Isolated Redis started on a non-operational loopback port.", flush=True)
    return server


def main(arguments: list[str]) -> int:
    location = (CLUSTERS / str(uuid.uuid4())).resolve()
    if not location.is_relative_to(CLUSTERS.resolve()):
        raise RuntimeError("Test cluster path escaped the ignored local directory")
    location.mkdir(parents=True)
    data = location / "data"
    password_file = location / "initial-password"
    log = location / "postgres.log"
    password = secrets.token_urlsafe(32)
    password_file.write_text(password, encoding="utf-8")
    port = free_loopback_port()
    started = False
    redis_server = None
    owns_redis_env = False
    try:
        run_tool(
            "initdb",
            "-D",
            str(data),
            "-U",
            "bims_test",
            "--auth=scram-sha-256",
            "--encoding=UTF8",
            "--locale=C",
            "--pwfile",
            str(password_file),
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
        )
        started = True
        environment = {**os.environ, "PGPASSWORD": password}
        run_tool(
            "createdb",
            "-h",
            "127.0.0.1",
            "-p",
            str(port),
            "-U",
            "bims_test",
            "bims_test_base",
            env=environment,
        )
        os.environ.update(
            {
                "DJANGO_SECRET_KEY": secrets.token_urlsafe(48),
                "DJANGO_DEBUG": "false",
                "DJANGO_ENABLE_GIS": "true",
                "POSTGRES_DB": "bims_test_base",
                "POSTGRES_USER": "bims_test",
                "POSTGRES_PASSWORD": password,
                "POSTGRES_HOST": "127.0.0.1",
                "POSTGRES_PORT": str(port),
                "PRIVATE_MEDIA_ROOT": str(location / "private-media"),
            }
        )
        sys.path.insert(0, str(ROOT / "backend"))
        os.chdir(ROOT / "backend")
        # The workspace may deny writes to backend/.pytest_cache. Test results
        # do not require that optional cache.
        if arguments in (
            ["--multi-device"],
            ["--schema"],
            ["--account-security-browser"],
            ["--staff-identity-migrations"],
        ):
            if os.environ.get("BIMS_ISOLATED_CONCURRENCY") != "1":
                raise RuntimeError("Isolated acceptance opt-in required.")

            if port in (5432, 55432):
                raise RuntimeError("Reserved operational port selected.")

            if arguments == ["--schema"]:
                redis_server = configure_schema_redis(location)
                owns_redis_env = redis_server is not None

            os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"

            import django

            django.setup()

            from django.core.management import call_command
            from django.db import connections

            from gis.multi_device_acceptance import (
                run_acceptance,
                verify_database,
            )

            try:
                verify_database()

                with connections["default"].cursor() as cursor:
                    cursor.execute("SHOW data_directory")
                    actual_directory = Path(cursor.fetchone()[0]).resolve()

                if actual_directory != data.resolve():
                    raise RuntimeError("Connected cluster identity mismatch.")

                print(
                    "PASS: Fresh isolated cluster verified.",
                    flush=True,
                )

                print(
                    "Initializing disposable database schema.",
                    flush=True,
                )

                call_command(
                    "migrate",
                    interactive=False,
                    verbosity=0,
                )

                if arguments == ["--staff-identity-migrations"]:
                    worker = runpy.run_path(
                        str(ROOT / "scripts" / "staff_identity_migration_acceptance.py")
                    )
                    worker["run_acceptance"]()
                    return 0

                if arguments == ["--account-security-browser"]:
                    browser_acceptance = runpy.run_path(
                        str(ROOT / "scripts" / "account_security_browser.py")
                    )
                    browser_acceptance["run_acceptance"](location)
                    return 0

                if arguments == ["--schema"]:
                    call_command("makemigrations", check=True, dry_run=True)
                    call_command("migrate", check=True, interactive=False, verbosity=0)
                    call_command("check")
                    call_command("check", deploy=True)
                    call_command("spectacular", validate=True, file=str(location / "schema.yml"))
                    print("PASS: Isolated migration state and OpenAPI validation.")
                    return 0

                from django.test.utils import (
                    setup_test_environment,
                    teardown_test_environment,
                )

                setup_test_environment()

                try:
                    run_acceptance()
                finally:
                    teardown_test_environment()

                return 0

            finally:
                connections.close_all()

        sys.argv = ["pytest", "-p", "no:cacheprovider", *arguments]
        try:
            runpy.run_module("pytest", run_name="__main__")
        except SystemExit as result:
            return int(result.code or 0)
        return 0
    finally:
        if owns_redis_env:
            os.environ.pop("BIMS_RATE_LIMIT_REDIS_URL", None)
        if redis_server is not None:
            try:
                redis_server.stop()
                print("Isolated Redis stopped.", flush=True)
            except Exception:
                print("Isolated Redis stop needs operator review.")
        password_file.unlink(missing_ok=True)
        stopped = not started
        if started:
            try:
                run_tool("pg_ctl", "-D", str(data), "-m", "fast", "-w", "stop")
                stopped = True
            except RuntimeError:
                print("Isolated test cluster stop needs operator review.")
        if stopped:
            print("Isolated synthetic test cluster stopped; ignored artifacts retained.")


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
