"""Deployment health, process-group and configuration regression safeguards."""

import importlib.util
import io
import os
import re
import runpy
import secrets
import signal
import subprocess
import sys
from pathlib import Path
from unittest.mock import MagicMock, call, patch

import pytest
from django.conf import settings
from django.test import Client, RequestFactory, override_settings

from common.deployment_health import (
    WORKER_BODY,
    WORKER_PATH,
    DeploymentWorkerHealthMiddleware,
)

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def supervisor():
    path = ROOT / "infra/railway/supervise.py"
    spec = importlib.util.spec_from_file_location("railway_supervisor", path)
    module = importlib.util.module_from_spec(spec)
    with patch("django.setup"):
        spec.loader.exec_module(module)
    return module


def test_rejects_invalid_port_before_launch(supervisor, monkeypatch):
    monkeypatch.setenv("PORT", "80")
    with patch.object(supervisor.subprocess, "Popen") as spawn:
        with pytest.raises(ValueError, match="PORT"):
            supervisor.main()
        spawn.assert_not_called()


@pytest.mark.parametrize("launch_error", [False, True])
def test_child_failure_cleans_all_owned_groups(supervisor, monkeypatch, launch_error):
    monkeypatch.setenv("PORT", "8080")
    first = MagicMock(pid=101)
    first.poll.return_value = 0 if not launch_error else None
    sibling = MagicMock(pid=102)
    event = MagicMock()
    event.wait.return_value = False
    with (
        patch.object(supervisor.signal, "signal"),
        patch.object(supervisor.threading, "Event", return_value=event),
        patch.object(supervisor.threading, "Thread"),
        patch.object(supervisor, "ThreadingHTTPServer"),
        patch.object(supervisor.os, "getpgrp", return_value=999, create=True),
        patch.object(supervisor, "group_exists", return_value=False),
        patch.object(
            supervisor.subprocess,
            "Popen",
            side_effect=[
                first,
                OSError("synthetic") if launch_error else sibling,
            ],
        ),
        patch.object(supervisor.os, "killpg", create=True) as kill,
    ):
        if launch_error:
            with pytest.raises(OSError):
                supervisor.main()
        else:
            assert supervisor.main() == 1
        assert call(101, supervisor.signal.SIGTERM) in kill.call_args_list
        if not launch_error:
            assert call(102, supervisor.signal.SIGTERM) in kill.call_args_list
        first.wait.assert_called_once_with(timeout=1)


def test_exited_leader_descendants_receive_term_then_kill(supervisor):
    leader = MagicMock(pid=101)
    leader.poll.return_value = 0
    with (
        patch.object(supervisor.os, "getpgrp", return_value=999, create=True),
        patch.object(supervisor.os, "killpg", create=True) as kill,
        patch.object(supervisor, "group_exists", return_value=True),
    ):
        supervisor.stop_children([leader], grace_seconds=0)
    assert kill.call_args_list == [call(101, signal.SIGTERM), call(101, signal.SIGKILL)]


@pytest.mark.parametrize("unsafe", [0, 1, 999])
def test_cleanup_never_signals_unsafe_group(supervisor, unsafe):
    with (
        patch.object(supervisor.os, "getpgrp", return_value=999, create=True),
        patch.object(supervisor.os, "killpg", create=True) as kill,
    ):
        with pytest.raises(RuntimeError, match="unsafe"):
            supervisor.stop_children([MagicMock(pid=unsafe)], grace_seconds=0)
        kill.assert_not_called()


@pytest.mark.skipif(sys.platform != "linux", reason="Real POSIX process-group acceptance")
def test_real_exited_group_leader_does_not_leave_running_descendant(supervisor, tmp_path):
    ready = tmp_path / "descendant-ready"
    descendant_code = (
        "import signal,time; from pathlib import Path; "
        "signal.signal(signal.SIGTERM, signal.SIG_IGN); "
        f"Path({str(ready)!r}).touch(); time.sleep(60)"
    )
    leader_code = (
        "import subprocess,sys,time; from pathlib import Path; "
        f'p=subprocess.Popen([sys.executable, "-c", {descendant_code!r}], '
        "stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); "
        f"\nwhile not Path({str(ready)!r}).exists(): time.sleep(.01)"
        "\nprint(p.pid, flush=True)"
    )
    leader = subprocess.Popen(
        [sys.executable, "-c", leader_code],
        start_new_session=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        output, _ = leader.communicate(timeout=5)
        descendant_pid = int(output.strip())
        assert leader.returncode == 0
        supervisor.stop_children([leader], grace_seconds=0.15)
        # A reparented zombie may await PID1 reaping, but cannot run or hold sockets.
        import time

        for _ in range(50):
            stat = Path(f"/proc/{descendant_pid}/stat")
            try:
                state = stat.read_text().split(") ", 1)[1]
            except (FileNotFoundError, ProcessLookupError):
                break
            if state.startswith("Z"):
                break
            time.sleep(0.01)
        else:
            pytest.fail("Descendant still running after owned group cleanup")
    finally:
        try:
            os.killpg(leader.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        leader.wait(timeout=2)


@pytest.mark.parametrize(
    "failure", [None, "database", "redis", "timeout", "http", "status", "body"]
)
def test_health_requires_bounded_real_worker_response(supervisor, failure):
    handler = object.__new__(supervisor.Health)
    handler.path = "/healthz"
    handler.wfile = io.BytesIO()
    handler.send_response = MagicMock()
    handler.send_header = MagicMock()
    handler.end_headers = MagicMock()
    database = MagicMock()
    if failure == "database":
        database.cursor.side_effect = supervisor.DatabaseError("private infrastructure detail")
    worker = MagicMock()
    worker.getresponse.return_value.status = 403 if failure == "status" else 200
    worker.getresponse.return_value.read.return_value = (
        b"wrong" if failure == "body" else WORKER_BODY
    )
    if failure == "timeout":
        worker.getresponse.side_effect = TimeoutError("private infrastructure detail")
    if failure == "http":
        worker.getresponse.side_effect = supervisor.HTTPException("private infrastructure detail")
    with (
        patch.object(supervisor, "HTTPConnection", return_value=worker) as connect,
        patch.object(supervisor, "connection", database),
        patch.object(supervisor, "connections"),
        patch.object(supervisor.transaction, "atomic"),
        patch.object(supervisor, "redis_client") as redis,
    ):
        if failure == "redis":
            redis.return_value.get.side_effect = supervisor.RedisError("private detail")
        handler.do_GET()
    connect.assert_called_once_with("127.0.0.1", 8000, timeout=1.5)
    worker.close.assert_called_once()
    assert worker.request.call_args.args == ("GET", WORKER_PATH)
    assert set(worker.request.call_args.kwargs["headers"]) == {
        "Host",
        "X-Forwarded-Proto",
        "Connection",
    }
    handler.send_response.assert_called_once_with(503 if failure else 200)
    assert handler.wfile.getvalue() == (
        b'{"status":"unavailable"}' if failure else b'{"status":"ready"}'
    )


def test_private_worker_path_and_normal_api_security():
    with (
        override_settings(
            ALLOWED_HOSTS=["demo.example"],
            MIDDLEWARE=[
                *settings.MIDDLEWARE,
                "common.deployment_health.DeploymentWorkerHealthMiddleware",
            ],
        ),
        patch("common.rate_limit_middleware.consume", return_value=0) as consume,
    ):
        client = Client(HTTP_HOST="demo.example", REMOTE_ADDR="127.0.0.1")
        response = client.get(WORKER_PATH, secure=True)
        assert response.status_code == 200 and response.content == WORKER_BODY
        consume.assert_not_called()
        assert client.get("/api/v1/readiness/", secure=True).status_code == 403
        consume.assert_called_once()
        assert (
            Client(HTTP_HOST="demo.example", REMOTE_ADDR="192.0.2.1")
            .get(
                WORKER_PATH,
                secure=True,
                HTTP_X_FORWARDED_FOR="127.0.0.1",
            )
            .status_code
            == 404
        )


def test_worker_path_does_not_intercept_normal_requests():
    downstream = MagicMock()
    middleware = DeploymentWorkerHealthMiddleware(downstream)
    request = RequestFactory().get("/api/v1/session/")
    assert middleware(request) == downstream.return_value
    downstream.assert_called_once_with(request)


@pytest.fixture
def safe_railway(monkeypatch):
    from config import settings as base

    monkeypatch.setattr(base, "DEBUG", False)
    monkeypatch.setattr(base, "GIS_ENABLED", True)
    monkeypatch.setattr(base, "TRUST_PROXY_SSL_HEADER", "true")
    monkeypatch.setattr(base, "SECRET_KEY", secrets.token_urlsafe(64))
    monkeypatch.setattr(
        base,
        "RATE_LIMITS",
        {
            "BACKEND": "redis",
            "REDIS_URL": "redis://bims:test-only-password@redis.invalid/0",
            "TRUSTED_PROXIES": (),
        },
    )
    monkeypatch.setenv("DJANGO_ALLOWED_HOSTS", "demo.example")
    monkeypatch.setenv("PRIVATE_MEDIA_ROOT", "/data/private-media")
    return base


@pytest.mark.parametrize("invalid", ["debug", "gis", "proxy", "media"])
def test_railway_settings_reject_unsafe_configuration(safe_railway, monkeypatch, invalid):
    if invalid == "debug":
        monkeypatch.setattr(safe_railway, "DEBUG", True)
    elif invalid == "gis":
        monkeypatch.setattr(safe_railway, "GIS_ENABLED", False)
    elif invalid == "proxy":
        monkeypatch.setitem(safe_railway.RATE_LIMITS, "TRUSTED_PROXIES", ("127.0.0.1/32",))
    else:
        monkeypatch.setenv("PRIVATE_MEDIA_ROOT", "/tmp")
    with pytest.raises(ValueError):
        runpy.run_module("config.railway_settings")


@pytest.mark.parametrize(
    "host",
    [
        None,
        "",
        " ",
        "*",
        "*.example",
        ".example",
        "https://demo.example",
        "demo.example:443",
        "demo.example/path",
        "demo example",
        "demo.example,,other.example",
        "-demo.example",
        "demo-.example",
        "a..example",
        "demo_example",
        "999.999.999.999",
        "::1",
        "[bad]",
        "[fe80::1%lo]",
        "a" * 64 + ".example",
    ],
)
def test_hosts_are_explicit_and_valid(safe_railway, monkeypatch, host):
    if host is None:
        monkeypatch.delenv("DJANGO_ALLOWED_HOSTS", raising=False)
    else:
        monkeypatch.setenv("DJANGO_ALLOWED_HOSTS", host)
    with pytest.raises(ValueError, match="DJANGO_ALLOWED_HOSTS"):
        runpy.run_module("config.railway_settings")


@pytest.mark.parametrize(
    "host", ["demo.example", "demo.example, other.example", "127.0.0.1", "[::1]"]
)
def test_valid_explicit_hosts(safe_railway, monkeypatch, host):
    monkeypatch.setenv("DJANGO_ALLOWED_HOSTS", host)
    assert runpy.run_module("config.railway_settings")["ALLOWED_HOSTS"]


@pytest.mark.parametrize(
    "url",
    [
        "redis://bims@redis.invalid/0",
        "redis://bims:@redis.invalid/0",
        "redis://bims:%20@redis.invalid/0",
        "redis://default:private-value@redis.invalid/0",
        "redis://bims:bad%password@redis.invalid/0",
    ],
)
def test_restricted_redis_password_required(safe_railway, monkeypatch, url):
    monkeypatch.setitem(safe_railway.RATE_LIMITS, "REDIS_URL", url)
    with pytest.raises(ValueError, match="restricted bims") as error:
        runpy.run_module("config.railway_settings")
    assert url not in str(error.value) and "private-value" not in str(error.value)


@pytest.mark.parametrize(
    "secret",
    [
        "",
        "short",
        "a" * 80,
        "django-insecure-" + "abc123" * 15,
        "replace-with-a-secret-" * 4,
        "A bC!dE3fG4hI5jK6" * 5,
    ],
)
def test_weak_deployment_secret_rejected_without_disclosure(safe_railway, monkeypatch, secret):
    monkeypatch.setattr(safe_railway, "SECRET_KEY", secret)
    with pytest.raises(ValueError, match="strong independent") as error:
        runpy.run_module("config.railway_settings")
    if secret:
        assert secret not in str(error.value)


def test_entrypoint_bytes_are_lf_and_attributes_enforce_it():
    content = (ROOT / "infra/railway/entrypoint.sh").read_bytes()
    assert content.startswith(b"#!/bin/sh\n") and b"\r" not in content
    assert "*.sh text eol=lf" in (ROOT / ".gitattributes").read_text()


def _context_includes(relative: str) -> bool:
    """Evaluate the repository's simple ordered Docker glob subset and parents.

    This is a source inventory check, not a substitute for a BuildKit build.
    Unsupported pattern syntax fails rather than silently widening the estimate.
    """
    included = True
    parents = [relative, *(p.as_posix() for p in Path(relative).parents if str(p) != ".")]
    for line in (ROOT / ".dockerignore").read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        allow = line.startswith("!")
        pattern = line.lstrip("!").strip("/")
        assert not any(c in pattern for c in "?[\\"), "Unsupported context glob"
        expression = ""
        index = 0
        while index < len(pattern):
            if pattern[index : index + 3] == "**/":
                expression += "(?:.*/)?"
                index += 3
            elif pattern[index : index + 2] == "**":
                expression += ".*"
                index += 2
            elif pattern[index] == "*":
                expression += "[^/]*"
                index += 1
            else:
                expression += re.escape(pattern[index])
                index += 1
        if any(re.fullmatch(expression, candidate) for candidate in parents):
            included = allow
    return included


def test_context_contains_runtime_migrations_and_pwa_resources():
    required = [
        ROOT / "backend/manage.py",
        ROOT / "backend/requirements.lock",
        ROOT / "backend/requirements-production.txt",
        ROOT / "backend/requirements-security.txt",
        ROOT / "frontend/index.html",
        ROOT / "frontend/package-lock.json",
        ROOT / "frontend/vite.config.ts",
        ROOT / "frontend/build/pwa.ts",
        ROOT / "infra/railway/Caddyfile",
        ROOT / "infra/railway/entrypoint.sh",
        ROOT / "infra/railway/supervise.py",
    ]
    for app in (
        "accounts",
        "analytics",
        "audit",
        "common",
        "config",
        "gis",
        "households",
        "profiling",
    ):
        required.extend((ROOT / "backend" / app).rglob("*.py"))
        required.extend((ROOT / "backend" / app / "migrations").glob("*.sql"))
    required.extend((ROOT / "frontend/src").rglob("*"))
    required.extend((ROOT / "frontend/public").rglob("*"))
    for path in required:
        if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".code-workspace":
            assert _context_includes(path.relative_to(ROOT).as_posix()), path.relative_to(ROOT)
    plugin = (ROOT / "frontend/build/pwa.ts").read_text().split("];", 1)[0]
    for public_path in re.findall(r'"(/[^\"]+)"', plugin):
        source = (
            ROOT / "frontend/index.html"
            if public_path == "/index.html"
            else (ROOT / "frontend/public" / public_path.lstrip("/"))
        )
        assert source.is_file()
    for filename in (
        "0002_boundary_validation_evidence.sql",
        "0002_boundary_validation_evidence.reverse.sql",
        "0004_harden_gis_database_guards.sql",
    ):
        assert (ROOT / "backend/gis/migrations" / filename).is_file()


@pytest.mark.parametrize(
    "path",
    [
        "backend/.env",
        "backend/.env.example",
        "backend/config/credentials",
        "backend/exports/residents.csv",
        "backend/config/unreviewed.json",
        "backend/backup.sql",
        "backend/.venv/secret.py",
        "backend/.local/config.py",
        ".git/config",
        "artifacts/example.py",
        ".local/example.py",
        "backend/private-media/photo.jpg",
        "frontend/.env.production",
        "frontend/Profiling.backup.txt",
        "frontend/node_modules/a.js",
        "frontend/src/example.backup.tsx",
        "frontend/src/example.key",
        "infra/private-secret",
        "infra/railway/private.env",
        "frontend/dist/index.html",
    ],
)
def test_context_excludes_unreviewed_and_private_paths(path):
    assert not _context_includes(path)


def test_worker_probe_over_actual_django_http(supervisor):
    import threading
    from http.client import HTTPConnection
    from wsgiref.simple_server import WSGIRequestHandler, make_server

    from django.core.handlers.wsgi import WSGIHandler

    class QuietHandler(WSGIRequestHandler):
        def log_message(self, *args):
            pass

    with override_settings(
        ALLOWED_HOSTS=["demo.example"],
        MIDDLEWARE=[
            *settings.MIDDLEWARE,
            "common.deployment_health.DeploymentWorkerHealthMiddleware",
        ],
        SECURE_PROXY_SSL_HEADER=("HTTP_X_FORWARDED_PROTO", "https"),
        SECURE_SSL_REDIRECT=True,
    ):
        server = make_server("127.0.0.1", 0, WSGIHandler(), handler_class=QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            handler = object.__new__(supervisor.Health)
            handler.path = "/healthz"
            handler.wfile = io.BytesIO()
            handler.send_response = MagicMock()
            handler.send_header = MagicMock()
            handler.end_headers = MagicMock()
            with (
                patch.object(
                    supervisor,
                    "HTTPConnection",
                    side_effect=lambda host, port, timeout: HTTPConnection(
                        host, server.server_port, timeout=timeout
                    ),
                ),
                patch.object(supervisor, "connection"),
                patch.object(supervisor, "connections"),
                patch.object(supervisor.transaction, "atomic"),
                patch.object(supervisor, "redis_client"),
                patch.object(supervisor.settings, "ALLOWED_HOSTS", ["demo.example"]),
            ):
                handler.do_GET()
            handler.send_response.assert_called_once_with(200)
            assert handler.wfile.getvalue() == b'{"status":"ready"}'
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)
