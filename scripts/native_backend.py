"""Launch native development from one checkout using explicitly reviewed configuration."""

import os
import runpy
import sys
from pathlib import Path

from dev import load_environment


def main() -> None:
    if sys.argv[1:] not in ([], ["--check"]):
        raise SystemExit("Usage: native_backend.py [--check]")
    root = Path(__file__).resolve().parent.parent
    config = Path(os.environ.get("BIMS_NATIVE_ENV_FILE", ""))
    if not config.is_absolute() or not config.is_file():
        raise SystemExit(
            "Select an existing absolute private BIMS_NATIVE_ENV_FILE path."
        )
    if os.name != "nt" and config.stat().st_mode & 0o077:
        raise SystemExit("The native environment file must be private (chmod 600).")
    load_environment(config)
    required = ("BIMS_EXPECTED_DATA_DIRECTORY", "BIMS_EXPECTED_CLUSTER_ID")
    if any(not os.environ.get(key) for key in required):
        raise SystemExit(
            "Pin the existing native cluster directory and identifier first."
        )
    sys.path.insert(0, str(root / "backend"))
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    import django

    django.setup()
    from django.conf import settings
    from django.core.management import call_command
    from django.db import connection

    db = connection.settings_dict
    if (
        not settings.GIS_ENABLED
        or settings.DEBUG
        or not settings.SESSION_COOKIE_SECURE
        or not settings.CSRF_COOKIE_SECURE
        or getattr(settings, "SECURE_PROXY_SSL_HEADER", None)
        != ("HTTP_X_FORWARDED_PROTO", "https")
        or db["NAME"] != "bis_gis_test"
        or str(db["PORT"]) != "55432"
        or not (db["HOST"] in ("127.0.0.1", "::1") or Path(db["HOST"]).is_absolute())
    ):
        raise SystemExit(
            "Native development configuration is not the pinned private GIS demo."
        )
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT current_database(), current_user, current_setting('data_directory'), "
            "current_setting('port'), system_identifier::text FROM pg_catalog.pg_control_system()"
        )
        name, user, directory, port, cluster = cursor.fetchone()
    if (
        name != db["NAME"]
        or user != db["USER"]
        or port != "55432"
        or directory != os.environ["BIMS_EXPECTED_DATA_DIRECTORY"]
        or cluster != os.environ["BIMS_EXPECTED_CLUSTER_ID"]
    ):
        raise SystemExit("Native database identity mismatch; no server started.")
    connection.close()
    call_command("check")
    call_command("migrate", check=True, interactive=False, verbosity=0)
    if sys.argv[1:] == ["--check"]:
        print("PASS: pinned native configuration, system checks and migration state.")
        return
    os.chdir(root / "backend")
    sys.argv = ["manage.py", "runserver", "127.0.0.1:8001", "--noreload"]
    runpy.run_path(str(root / "backend/manage.py"), run_name="__main__")


if __name__ == "__main__":
    main()
