"""Administrator authenticator challenge endpoints."""

import json

from django.db import transaction
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_protect
from django.views.decorators.http import require_GET, require_POST

from common.rate_limits import Budget, LimiterUnavailable, consume, rejection

from .admin_services import _lock_administration
from .capabilities import Role
from .mfa import MFAUnavailable, verify_administrator_code
from .models import AccountAuthorization, AdministratorMFA
from .session_security import (
    SESSION_REVISION_KEY,
    administrator_challenge_is_valid,
    administrator_mfa_is_valid,
    authorization_session_is_valid,
    bind_administrator_mfa,
)


def response(data, status=200):
    result = JsonResponse(data, status=status)
    result["Cache-Control"] = "private, no-store"
    return result


def administrator_state(request):
    if not authorization_session_is_valid(request):
        return None

    return AccountAuthorization.objects.filter(
        account_id=request.user.pk,
        account__is_active=True,
        role=Role.SYSTEM_ADMIN,
        revision=request.session[SESSION_REVISION_KEY],
    ).first()


@require_GET
def administrator_mfa_status(request):
    state = administrator_state(request)

    if state is None:
        return response({"detail": "Access denied."}, 403)

    enrolled = AdministratorMFA.objects.filter(
        authorization=state,
        confirmed_at__isnull=False,
    ).exists()

    verified = enrolled and administrator_mfa_is_valid(request)

    return response(
        {
            "enrolled": enrolled,
            "verified": verified,
            "challenge_valid": (not verified and administrator_challenge_is_valid(request)),
        }
    )


@require_POST
@csrf_protect
def administrator_mfa_verify(request):
    state = administrator_state(request)

    if state is None:
        return response({"detail": "Access denied."}, 403)

    if not administrator_challenge_is_valid(request):
        return response(
            {"detail": "Sign in again to verify your identity."},
            403,
        )

    try:
        wait = consume(
            [
                Budget("mfa_account", str(request.user.pk)),
                Budget("mfa_ip", request.rate_limit_ip),
            ]
        )
    except LimiterUnavailable:
        return rejection()

    if wait:
        return rejection(wait)

    try:
        payload = json.loads(request.body)
    except (ValueError, UnicodeDecodeError):
        return response({"detail": "Invalid request."}, 400)

    if not isinstance(payload, dict) or set(payload) != {"code"}:
        return response({"detail": "Invalid request."}, 400)

    try:
        with transaction.atomic():
            _lock_administration()

            if not administrator_challenge_is_valid(request):
                return response(
                    {"detail": "Sign in again to verify your identity."},
                    403,
                )

            verified = verify_administrator_code(
                account_id=request.user.pk,
                revision=request.session[SESSION_REVISION_KEY],
                code=payload["code"],
            )

            if not verified:
                return response(
                    {"detail": "Authenticator verification failed."},
                    403,
                )

            bind_administrator_mfa(request)

    except MFAUnavailable:
        return response(
            {"detail": "Authenticator verification unavailable."},
            503,
        )

    return response({"verified": True})
