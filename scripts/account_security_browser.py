"""Disposable real-HTTP browser fixture; never registered in application URLs."""

import io
import json
import logging
import os
import secrets
import subprocess
import threading
import time
from datetime import timedelta
from pathlib import Path
from socketserver import ThreadingMixIn
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server


def run_acceptance(location: Path) -> None:
    import pyotp
    from accounts import mfa
    from accounts.activation import activation_tokens, complete_activation
    from accounts.admin_services import provision_account
    from accounts.capabilities import Role
    from accounts.models import AccountAuthorization, User
    from audit.models import AuditEvent
    from cryptography.fernet import Fernet
    from django.core.exceptions import ValidationError
    from django.core.wsgi import get_wsgi_application
    from django.db import close_old_connections, connection
    from django.utils import timezone
    from rest_framework.exceptions import PermissionDenied

    if os.environ.get("BIMS_ISOLATED_SECURITY_ACCEPTANCE") != "1":
        raise RuntimeError("Explicit security acceptance opt-in required.")
    with connection.cursor() as cursor:
        cursor.execute("SHOW data_directory")
        if Path(cursor.fetchone()[0]).resolve() != (location / "data").resolve():
            raise RuntimeError("Disposable cluster identity mismatch.")
    client_root = Path(os.environ["BIMS_SECURITY_BROWSER_ROOT"]).resolve()
    if not (client_root / "scripts/check_account_security_browser.mjs").is_file():
        raise RuntimeError("Explicit browser source root required.")
    os.environ["BIMS_MFA_ENCRYPTION_KEY"] = Fernet.generate_key().decode()
    clock = [int(time.time())]
    mfa.time = lambda: clock[0]
    accounts = {}
    authenticators = {}
    for name in ("issuer", "administrator"):
        password = secrets.token_urlsafe(32)
        user = User.objects.create_user(
            username=f"synthetic-browser-{name}", password=password
        )
        AccountAuthorization.objects.create(account=user, role=Role.SYSTEM_ADMIN)
        secret = mfa.generate_secret()
        if not mfa.enroll_administrator(
            account_id=user.pk,
            secret=secret,
            code=pyotp.TOTP(secret).at(clock[0] - 30),
        ):
            raise RuntimeError("Synthetic enrollment failed.")
        authenticators[name] = secret
        accounts[name] = {
            "id": user.pk,
            "username": user.username,
            "password": password,
        }
    issuer = User.objects.get(pk=accounts["issuer"]["id"])
    for name in ("staff", "activation"):
        user = provision_account(
            actor=issuer,
            username=f"synthetic-browser-{name}",
            display_name=f"Synthetic {name}",
            role=Role.BARANGAY_STAFF,
        )
        accounts[name] = {"id": user.pk, "username": user.username}

    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    request_logger = logging.getLogger("django.request")
    request_logger.addHandler(handler)
    control_token = secrets.token_urlsafe(32)
    application = get_wsgi_application()

    def fixture(environ, start_response):
        if environ.get("PATH_INFO") != "/__security_fixture__/":
            return application(environ, start_response)
        if environ.get("REQUEST_METHOD") != "POST" or not secrets.compare_digest(
            environ.get("HTTP_X_BIMS_TEST_CONTROL", ""),
            control_token,
        ):
            start_response("403 Forbidden", [("Content-Type", "application/json")])
            return [b"{}"]
        close_old_connections()
        try:
            length = int(environ.get("CONTENT_LENGTH") or "0")
            if not 0 < length <= 65536:
                raise ValueError("Invalid fixture payload length.")
            payload = json.loads(environ["wsgi.input"].read(length))
            operation = payload["operation"]
            if operation == "bootstrap":
                result = {"accounts": accounts}
            elif operation == "code":
                if payload.get("advance"):
                    clock[0] += 30
                result = {
                    "code": pyotp.TOTP(authenticators[payload["name"]]).at(clock[0])
                }
            elif operation == "expire":
                user_id = accounts[payload["name"]]["id"]
                User.objects.filter(pk=user_id).update(
                    temporary_password_issued_at=timezone.now() - timedelta(days=2),
                    temporary_password_expires_at=timezone.now() - timedelta(days=1),
                )
                result = {"ok": True}
            elif operation == "complete":
                try:
                    complete_activation(
                        account_id=accounts["activation"]["id"],
                        token=payload["token"],
                        password=payload["password"],
                    )
                    result = {"accepted": True}
                except (ValidationError, PermissionDenied) as error:
                    user = User.objects.get(pk=accounts["activation"]["id"])
                    result = {
                        "accepted": False,
                        "rejection_codes": [
                            item.code or "activation_state_or_token"
                            for item in getattr(error, "error_list", [])
                        ],
                        "flags": {
                            "active": user.is_active,
                            "pending": user.authorization_state.initial_activation_pending,
                            "usable": user.has_usable_password(),
                            "token_valid": activation_tokens.check_token(
                                user, payload["token"]
                            ),
                        },
                    }
            elif operation == "leaks":
                evidence = stream.getvalue() + str(list(AuditEvent.objects.values()))
                result = {
                    "clean": all(value not in evidence for value in payload["secrets"])
                }
            else:
                raise ValueError("Unknown fixture operation.")
            start_response(
                "200 OK",
                [("Content-Type", "application/json"), ("Cache-Control", "no-store")],
            )
            return [json.dumps(result).encode()]
        finally:
            close_old_connections()

    class Server(ThreadingMixIn, WSGIServer):
        daemon_threads = True

    class QuietHandler(WSGIRequestHandler):
        def log_message(self, *args):
            pass

    server = make_server("127.0.0.1", 0, fixture, Server, QuietHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        script = client_root / "scripts/check_account_security_browser.mjs"
        windows_script = subprocess.check_output(
            ["wslpath", "-w", str(script)], text=True
        ).strip()
        env = {
            **os.environ,
            "BIMS_SECURITY_BACKEND_URL": f"http://127.0.0.1:{server.server_port}",
            "BIMS_SECURITY_CONTROL_TOKEN": control_token,
            "WSLENV": ":".join(
                filter(
                    None,
                    [
                        os.environ.get("WSLENV", ""),
                        "BIMS_SECURITY_BACKEND_URL",
                        "BIMS_SECURITY_CONTROL_TOKEN",
                    ],
                )
            ),
        }
        completed = subprocess.run(
            ["/mnt/c/Program Files/nodejs/node.exe", windows_script],
            env=env,
            capture_output=True,
            check=False,
            text=True,
            timeout=240,
        )
        # Only fixed PASS/FAIL labels are retained, never raw browser exceptions.
        for line in completed.stdout.splitlines():
            if line.startswith(("PASS ", "FAIL ")):
                print(line, flush=True)
        if completed.returncode:
            raise RuntimeError(
                "Synthetic browser acceptance failed; see redacted stage labels."
            )
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        request_logger.removeHandler(handler)
        handler.close()
        print("Isolated browser HTTP fixture stopped.", flush=True)
