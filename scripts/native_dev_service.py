"""Development-only Django lifecycle; never migrates or manages database/Redis."""

import argparse
import fcntl
import os
import re
import signal
import subprocess
import sys
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HOME = Path.home() / "bis-gis"
PYTHON = HOME / ".venv/bin/python"
CONFIG = HOME / "native-dev.env"


class LifecycleBusy(Exception):
    """The protected operation did not run because its lock stayed busy."""


@contextmanager
def lifecycle_lock(path: Path, timeout_seconds: float = 30.0) -> Iterator[None]:
    """Keep one persistent lock inode; always close its handle, even on failure."""
    deadline = time.monotonic() + timeout_seconds
    announced = False
    with path.open("a") as lock:
        while True:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise LifecycleBusy(
                        "Django lifecycle is busy; lock wait timed out after "
                        f"{timeout_seconds:g} seconds. No backend action was taken. "
                        "Retry after the current operation finishes."
                    ) from None
                if not announced:
                    print(
                        "Another Django lifecycle operation is running; "
                        f"waiting up to {timeout_seconds:g} seconds...",
                        file=sys.stderr,
                        flush=True,
                    )
                    announced = True
                time.sleep(min(0.25, remaining))
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


def listener(retries: int = 3) -> int | None:
    output = subprocess.check_output(["ss", "-ltnp", "sport = :8001"], text=True)
    if "LISTEN" not in output:
        return None
    owners = set(re.findall(r"pid=(\d+)", output))
    if not owners and retries:
        time.sleep(0.1)
        return listener(retries - 1)
    if len(owners) != 1:
        raise SystemExit("Unknown/multiple port 8001 owners; inspect manually.")
    pid = int(owners.pop())
    process = Path(f"/proc/{pid}")
    args = process.joinpath("cmdline").read_bytes().split(b"\0")
    if process.joinpath("cwd").resolve() != ROOT / "backend" or not (
        str(ROOT / "scripts/native_backend.py").encode() in args
        or (b"runserver" in args and b"127.0.0.1:8001" in args)
    ):
        raise SystemExit(
            "Port 8001 belongs to an unrecognized process; refusing action."
        )
    return pid


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("start", "stop", "restart", "status"))
    parser.add_argument(
        "--lock-timeout-seconds",
        type=int,
        choices=range(301),
        default=30,
        metavar="0..300",
    )
    arguments = parser.parse_args()
    os.umask(0o077)
    # Lock in private Linux storage, never the shared Windows mount.
    with lifecycle_lock(HOME / "base04-django.lock", arguments.lock_timeout_seconds):
        pid = listener()
        action = arguments.action
        if action == "status":
            print(f"Django: {pid or 'stopped'}")
            return
        # No inherited Django/database/rate settings may shadow the private file.
        environment = {
            k: v
            for k, v in os.environ.items()
            if not k.startswith(("DJANGO_", "POSTGRES_", "BIMS_"))
            and k not in {"PYTHONPATH", "PYTHONHOME"}
        }
        environment["BIMS_NATIVE_ENV_FILE"] = str(CONFIG)
        command = [str(PYTHON), str(ROOT / "scripts/native_backend.py")]
        if action in {"start", "restart"}:
            subprocess.run(command + ["--check"], env=environment, check=True)
        if pid and action in {"stop", "restart"}:
            if listener() != pid:
                raise SystemExit("Listener changed; refusing termination.")
            os.kill(pid, signal.SIGTERM)
            deadline = time.monotonic() + 10
            while listener() and time.monotonic() < deadline:
                time.sleep(0.2)
            if listener():
                raise SystemExit("Django did not stop; no forced kill/replacement.")
            print(f"Stopped confirmed BIMS Django PID {pid}")
            pid = None
        if action == "stop":
            return
        if pid:
            print(
                f"Django already running: {pid}; use restart to reload saved settings."
            )
            return
        log = HOME / "base04-django.log"
        with log.open("ab") as stream:
            log.chmod(0o600)
            child = subprocess.Popen(
                command,
                cwd=ROOT,
                env=environment,
                stdin=subprocess.DEVNULL,
                stdout=stream,
                stderr=stream,
                start_new_session=True,
            )
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if listener() == child.pid:
                print(f"Django ready: PID {child.pid}; private log {log}")
                return
            if child.poll() is not None:
                raise SystemExit(f"Startup failed; inspect private log {log}")
            time.sleep(0.2)
        raise SystemExit(
            f"Startup unconfirmed; inspect private log {log} before retrying."
        )


if __name__ == "__main__":
    try:
        main()
    except LifecycleBusy as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(2) from None
