"""Run synthetic backend tests in a fresh, loopback-only PostgreSQL cluster."""

import os
import runpy
import secrets
import socket
import subprocess
import sys
import uuid
from pathlib import Path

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
            f"-h 127.0.0.1 -p {port}",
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
                "DJANGO_DEBUG": "true",
                "DJANGO_ENABLE_GIS": "false",
                "POSTGRES_DB": "bims_test_base",
                "POSTGRES_USER": "bims_test",
                "POSTGRES_PASSWORD": password,
                "POSTGRES_HOST": "127.0.0.1",
                "POSTGRES_PORT": str(port),
            }
        )
        sys.path.insert(0, str(ROOT / "backend"))
        os.chdir(ROOT / "backend")
        # The workspace may deny writes to backend/.pytest_cache. Test results
        # do not require that optional cache.
        sys.argv = ["pytest", "-p", "no:cacheprovider", *arguments]
        try:
            runpy.run_module("pytest", run_name="__main__")
        except SystemExit as result:
            return int(result.code or 0)
        return 0
    finally:
        password_file.unlink(missing_ok=True)
        stopped = not started
        if started:
            try:
                run_tool("pg_ctl", "-D", str(data), "-m", "fast", "-w", "stop")
                stopped = True
            except RuntimeError:
                print("Isolated test cluster stop needs operator review.")
        if stopped:
            print(
                "Isolated synthetic test cluster stopped; ignored artifacts retained."
            )


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
