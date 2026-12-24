"""Explicitly opted-in acceptance with disposable Redis and PostgreSQL only."""

import os
import runpy
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main() -> None:
    if os.environ.get("BIMS_ISOLATED_SECURITY_ACCEPTANCE") != "1":
        raise SystemExit("Explicit isolated security acceptance opt-in required.")
    sys.path.insert(0, str(ROOT / "backend"))
    if sys.argv[1:] == ["--account-security-browser"]:
        os.environ["BIMS_ADMINISTRATION_ENABLED"] = "true"
    from common.test_rate_limits_redis import DisposableRedis

    directory = ROOT / ".local" / "security-redis"
    directory.mkdir(parents=True, exist_ok=True)
    # Reuse the established random-port, loopback, password/ACL-protected fixture.
    # Credentials are never printed or put into subprocess command arguments.
    with tempfile.TemporaryDirectory(dir=directory) as temporary:
        server = DisposableRedis(Path(temporary))
        try:
            os.environ["BIMS_RATE_LIMIT_REDIS_URL"] = server.url
            print(
                "Isolated Redis started on a non-operational loopback port.", flush=True
            )
            runpy.run_path(
                str(ROOT / "scripts" / "test_backend_native.py"), run_name="__main__"
            )
        finally:
            server.stop()
            print("Isolated Redis stopped.", flush=True)


if __name__ == "__main__":
    main()
