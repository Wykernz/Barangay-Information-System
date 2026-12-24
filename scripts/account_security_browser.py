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
    from accounts.capabilities import Role
    from accounts.models import AccountAuthorization, User
    from accounts.staff_identities import (
        assign_initial_staff_role,
        create_staff_identity,
    )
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
    for name in ("issuer", "administrator", "recovery_target"):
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
        if name == "activation":
            # Explicit historical cohort for accepted token compatibility checks.
            user = User.objects.create_user(
                username=f"synthetic-browser-{name}", is_active=False
            )
            AccountAuthorization.objects.create(
                account=user,
                provisioning_origin="existing",
                role=Role.BARANGAY_STAFF,
                initial_activation_pending=True,
            )
        else:
            user = create_staff_identity(
                actor=issuer,
                username=f"synthetic-browser-{name}",
                display_name=f"Synthetic {name}",
            )
            assign_initial_staff_role(
                actor=issuer,
                account_id=user.pk,
                role=Role.BARANGAY_STAFF,
                expected_revision="1",
            )
        accounts[name] = {"id": user.pk, "username": user.username}

    for name in ("reactivation", "reactivation_peer", "ineligible"):
        password = secrets.token_urlsafe(32)
        user = User.objects.create_user(
            username=f"synthetic-browser-{name}", password=password
        )
        AccountAuthorization.objects.create(account=user, role=Role.BARANGAY_STAFF)
        accounts[name] = {
            "id": user.pk,
            "username": user.username,
            "password": password,
        }

    # Dedicated synthetic permission mutation fixtures.
    from accounts.capabilities import Capability, Decision, policy_decision
    from accounts.lifecycle import OPERATIONAL_ROLES
    from accounts.grant_policy import require_grant_target_eligibility
    from profiling.models import FormDefinition, Resident

    eligible_roles = sorted(
        (
            role for role in OPERATIONAL_ROLES
            if policy_decision(
                role, Capability.RESIDENT_VIEW
            ) == Decision.RESTRICTED
        ),
        key=lambda role: role.value,
    )

    if not eligible_roles:
        raise RuntimeError("No eligible synthetic permission role.")

    permission_user = User.objects.create_user(
        username="synthetic-browser-permission-subject",
        password=secrets.token_urlsafe(32),
        is_active=True,
        is_staff=False,
        is_superuser=False,
        password_change_required=False,
        password_changed_at=timezone.now(),
        temporary_password_issued_at=None,
        temporary_password_expires_at=None,
    )

    permission_state = AccountAuthorization.objects.create(
        account=permission_user,
        role=eligible_roles[0],
    )

    require_grant_target_eligibility(
        actor_id=issuer.pk,
        user=permission_user,
        state=permission_state,
    )

    permission_form = FormDefinition.objects.create(
        module=FormDefinition.Module.RESIDENTS,
        name="Synthetic browser permission form",
        status=FormDefinition.Status.ACTIVE,
        created_by=permission_user,
    )

    permission_resident = Resident.objects.create(
        form_definition=permission_form,
        given_name="Synthetic",
        family_name="Permission",
        created_by=permission_user,
    )

    accounts["permission_subject"] = {
        "id": permission_user.pk,
        "username": permission_user.username,
    }

    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    request_logger = logging.getLogger("django.request")
    request_logger.addHandler(handler)
    audit_logger = logging.getLogger("accounts.admin_api")
    audit_logger.addHandler(handler)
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
            elif operation == "bind_onboarding":
                user = User.objects.get(username="synthetic-browser-created-staff")
                state = user.authorization_state
                if (
                    state.role is not None
                    or state.provisioning_origin != "staff_identity"
                ):
                    raise RuntimeError("Unexpected onboarding fixture state.")
                accounts["previous_staff"] = accounts["staff"]
                accounts["staff"] = {"id": user.pk, "username": user.username}
                result = accounts["staff"]
            elif operation == "onboarding_audit":
                from uuid import UUID

                events = AuditEvent.objects.filter(
                    target_id=UUID(int=accounts["staff"]["id"])
                )
                result = {
                    "created": events.filter(
                        action="accounts.admin.identity_created"
                    ).count(),
                    "assigned": events.filter(
                        action="accounts.admin.initial_role_assigned"
                    ).count(),
                    "denied": events.filter(
                        action="accounts.admin.initial_role_assignment_denied"
                    ).count(),
                    "issued": events.filter(
                        action="accounts.temporary_password_issued"
                    ).count(),
                }
            elif operation == "changed_role_state":
                from uuid import UUID

                user = User.objects.get(pk=accounts["previous_staff"]["id"])
                state = user.authorization_state
                result = {
                    "role": state.role,
                    "revision": state.revision,
                    "pending": state.initial_activation_pending,
                    "active": user.is_active,
                    "reason": state.inactive_reason,
                    "audits": AuditEvent.objects.filter(
                        action="accounts.admin.role_change", target_id=UUID(int=user.pk)
                    ).count(),
                }
            elif operation == "code":
                if payload.get("advance"):
                    clock[0] += 30
                authenticator = pyotp.TOTP(authenticators[payload["name"]])
                accepted = {
                    authenticator.at(clock[0] + offset) for offset in (-30, 0, 30)
                }
                result = {
                    "code": authenticator.at(clock[0]),
                    "invalid_code": next(
                        f"{value:06d}"
                        for value in range(4)
                        if f"{value:06d}" not in accepted
                    ),
                }
            elif operation == "permission_state":
                from uuid import UUID

                permission_state.refresh_from_db()

                events = AuditEvent.objects.filter(
                    target_id=UUID(int=permission_user.pk)
                )

                result = {
                    "revision": str(permission_state.revision),
                    "record_id": str(permission_resident.pk),
                    "reference": permission_resident.reference,
                    "grant_count": permission_state.capability_grants.filter(
                        capability=Capability.RESIDENT_VIEW,
                        resource="resident",
                        record_id=permission_resident.pk,
                    ).count(),
                    "grant_audits": events.filter(
                        action="accounts.admin.capability_granted"
                    ).count(),
                    "revoke_audits": events.filter(
                        action="accounts.admin.capability_revoked"
                    ).count(),
                }
            elif operation == "recovery_state":
                from accounts.models import AdministratorMFA
                from uuid import UUID

                user = User.objects.get(
                    pk=accounts["recovery_target"]["id"]
                )
                state = user.authorization_state
                credential = AdministratorMFA.objects.get(authorization=state)

                result = {
                    "revision": str(state.revision),
                    "pending": credential.recovery_requested_at is not None,
                    "confirmed": credential.confirmed_at is not None,
                    "accepted_step_present": credential.last_accepted_step is not None,
                    "authorization_audits": AuditEvent.objects.filter(
                        action="accounts.admin.mfa_recovery_authorized",
                        target_id=UUID(int=user.pk),
                    ).count(),
                }
            elif operation == "expire":
                user_id = accounts[payload["name"]]["id"]
                User.objects.filter(pk=user_id).update(
                    temporary_password_issued_at=timezone.now() - timedelta(days=2),
                    temporary_password_expires_at=timezone.now() - timedelta(days=1),
                )
                result = {"ok": True}
            elif operation == "deactivate_reactivation":
                from accounts.admin_services import deactivate_account

                for name in ("reactivation", "reactivation_peer"):
                    deactivate_account(actor=issuer, account_id=accounts[name]["id"])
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
                    "clean": all(
                        value not in evidence
                        for value in [*payload["secrets"], *authenticators.values()]
                    )
                }
            elif operation == "denial_audit":
                from uuid import UUID

                events = list(
                    AuditEvent.objects.filter(action="accounts.admin.reactivate_denied")
                )
                categories = {"mfa_rejected", "target_ineligible", "target_unavailable"}
                verified_targets = {
                    UUID(int=entry["id"]) for entry in accounts.values()
                }
                result = {
                    "count": len(events),
                    "categories": {
                        category: sum(
                            event.metadata.get("category") == category
                            for event in events
                        )
                        for category in categories
                    },
                    "sanitized": all(
                        set(event.metadata) == {"category", "target_attribution"}
                        and event.metadata["category"] in categories
                        and event.metadata["target_attribution"] in {"target", "issuer"}
                        and event.actor_id == issuer.pk
                        and event.correlation_id is not None
                        and event.target_type == "accounts.user"
                        and event.target_id in verified_targets
                        for event in events
                    ),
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
            timeout=480,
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
        audit_logger.removeHandler(handler)
        handler.close()
        print("Isolated browser HTTP fixture stopped.", flush=True)
