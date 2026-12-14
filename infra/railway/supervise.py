"""One PID supervises both servers; health contains no infrastructure details."""

import os
import signal
import subprocess
import sys
import threading
import time
from contextlib import suppress
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
# Image places this module in /app/deploy and backend in /app/backend.
import django

django.setup()
from common.deployment_health import WORKER_BODY, WORKER_PATH
from common.rate_limits import redis_client
from django.conf import settings
from django.db import DatabaseError, connection, connections, transaction
from redis.exceptions import RedisError


class Health(BaseHTTPRequestHandler):
    def do_GET(self):
        status = 503
        if self.path == "/healthz":
            try:
                worker = HTTPConnection("127.0.0.1", 8000, timeout=1.5)
                try:
                    worker.request(
                        "GET",
                        WORKER_PATH,
                        headers={
                            "Host": settings.ALLOWED_HOSTS[0],
                            "X-Forwarded-Proto": "https",
                            "Connection": "close",
                        },
                    )
                    response = worker.getresponse()
                    if (
                        response.status != 200
                        or response.read(len(WORKER_BODY) + 1) != WORKER_BODY
                    ):
                        raise OSError("Worker health unavailable")
                finally:
                    worker.close()
                with transaction.atomic(), connection.cursor() as cursor:
                    cursor.execute("SET LOCAL statement_timeout = '1500ms'")
                    cursor.execute("SELECT 1")
                    cursor.fetchone()
                redis_client(settings.RATE_LIMITS["REDIS_URL"]).get(
                    "bims:{sec01}:v1:health"
                )
                status = 200
            except (DatabaseError, RedisError, OSError, HTTPException):
                status = 503
            finally:
                connections.close_all()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(
            b'{"status":"ready"}' if status == 200 else b'{"status":"unavailable"}'
        )

    def log_message(self, *args):
        pass


def group_exists(group: int) -> bool:
    try:
        os.killpg(group, 0)
    except ProcessLookupError:
        return False
    return True


def stop_children(children: list[subprocess.Popen], grace_seconds: float = 25) -> None:
    # start_new_session=True makes each recorded child PID its owned PGID.
    # Never rediscover a group through an exited/reused leader or signal our group.
    groups = [child.pid for child in children]
    if any(group <= 1 or group == os.getpgrp() for group in groups):
        raise RuntimeError("Refusing unsafe process group cleanup")
    for group in groups:
        with suppress(ProcessLookupError):
            os.killpg(group, signal.SIGTERM)
    deadline = time.monotonic() + grace_seconds
    while True:
        for child in children:
            child.poll()  # Reap leaders while tracking groups independently.
        remaining = [group for group in groups if group_exists(group)]
        if not remaining or time.monotonic() >= deadline:
            break
        time.sleep(min(0.05, max(0, deadline - time.monotonic())))
    for group in remaining:
        with suppress(ProcessLookupError):
            os.killpg(group, signal.SIGKILL)
    for child in children:
        child.wait(timeout=1)


def main() -> int:
    port = os.environ.get("PORT", "")
    if not port.isascii() or not port.isdecimal() or not 1024 <= int(port) <= 65535:
        raise ValueError("PORT must be between 1024 and 65535")
    stopped = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stopped.set())
    children = []
    health = ThreadingHTTPServer(("127.0.0.1", 8002), Health)
    threading.Thread(target=health.serve_forever, daemon=True).start()
    result = 0
    try:
        for command in (
            [
                "gunicorn",
                "config.wsgi:application",
                "--bind",
                "127.0.0.1:8000",
                "--workers",
                "2",
                "--timeout",
                "60",
                "--graceful-timeout",
                "20",
                "--forwarded-allow-ips",
                "",
                "--error-logfile",
                "-",
            ],
            [
                "caddy",
                "run",
                "--config",
                "/app/deploy/Caddyfile",
                "--adapter",
                "caddyfile",
            ],
        ):
            children.append(subprocess.Popen(command, start_new_session=True))
        while not stopped.wait(0.25):
            if any(child.poll() is not None for child in children):
                result = 1
                break
    finally:
        stop_children(children)
        health.shutdown()
        health.server_close()
    return result


if __name__ == "__main__":
    raise SystemExit(main())
