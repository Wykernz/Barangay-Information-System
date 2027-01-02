import json
import unicodedata
import uuid

from django.contrib.auth import authenticate, get_user_model, login, logout
from django.db import transaction
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.views.decorators.csrf import csrf_protect
from django.views.decorators.debug import sensitive_post_parameters, sensitive_variables
from django.views.decorators.http import require_GET, require_POST

from audit.context import current_correlation_id
from audit.models import AuditEvent
from audit.services import record_event
from common.rate_limits import Budget, LimiterUnavailable, consume, rejection

from .admin_services import _lock_administration
from .credentials import temporary_password_expired
from .lifecycle import authenticated_access_allowed
from .models import AccountAuthorization
from .session_security import bind_authorization_session


def _record_login_failed(username: str, *, reason: str, target=None) -> None:
    """Record a sanitized failed sign-in event without storing raw unknown usernames or secrets."""
    user_model = get_user_model()
    if target is None:
        target = user_model.objects.filter(username=username).only("pk").first()
    if target is not None:
        record_event(
            action="accounts.login_failed",
            target=target,
            actor=None,
            metadata={"outcome": "denied", "reason": reason, "account_matched": True},
        )
        return
    AuditEvent.objects.create(
        actor=None,
        action="accounts.login_failed",
        target_type=user_model._meta.label_lower,
        target_id=uuid.UUID(int=0),
        correlation_id=current_correlation_id.get(),
        metadata={"outcome": "denied", "reason": reason, "account_matched": False},
    )


@require_GET
def csrf(request):
    return JsonResponse({"csrfToken": get_token(request)})


@require_POST
@csrf_protect
@sensitive_post_parameters()
@sensitive_variables("password", "payload")
def sign_in(request):
    try:
        payload = json.loads(request.body)
    except (ValueError, UnicodeDecodeError):
        return JsonResponse({"detail": "Invalid request."}, status=400)
    if not isinstance(payload, dict):
        return JsonResponse({"detail": "Invalid request."}, status=400)
    username, password = payload.get("username"), payload.get("password")
    if not isinstance(username, str) or not isinstance(password, str):
        return JsonResponse({"detail": "Invalid credentials."}, status=400)
    if len(username) > 150 or len(password) > 1024:
        return JsonResponse({"detail": "Invalid credentials."}, status=400)
    try:
        username.encode("utf-8")
        password.encode("utf-8")
    except UnicodeEncodeError:
        return JsonResponse({"detail": "Invalid credentials."}, status=400)
    if "\x00" in username:
        return JsonResponse({"detail": "Invalid credentials."}, status=400)
    try:
        wait = consume(
            [
                Budget("login_account", unicodedata.normalize("NFKC", username).casefold()),
                Budget("login_ip", request.rate_limit_ip),
            ]
        )
    except LimiterUnavailable:
        return rejection()
    if wait:
        return rejection(wait)
    with transaction.atomic():
        _lock_administration()

        user = authenticate(
            request,
            username=username,
            password=password,
        )

        if user is None:
            _record_login_failed(username, reason="invalid_credentials")
            return JsonResponse(
                {"detail": "Invalid credentials."},
                status=401,
            )

        if temporary_password_expired(user):
            _record_login_failed(
                username,
                reason="temporary_password_expired",
                target=user,
            )
            return JsonResponse(
                {"detail": "Invalid credentials."},
                status=401,
            )

        state = AccountAuthorization.objects.filter(
            account_id=user.pk,
        ).first()

        if state is not None and not authenticated_access_allowed(user, state):
            _record_login_failed(
                username,
                reason="access_denied",
                target=user,
            )
            return JsonResponse(
                {"detail": "Invalid credentials."},
                status=401,
            )

        login(request, user)
        bind_authorization_session(request)
        record_event(
            action="accounts.login_succeeded",
            target=user,
            actor=user,
            metadata={"outcome": "succeeded"},
        )
    return JsonResponse({"username": user.username})


@require_POST
@csrf_protect
def sign_out(request):
    actor = request.user if request.user.is_authenticated else None
    logout(request)
    if actor is not None:
        record_event(
            action="accounts.logout",
            target=actor,
            actor=actor,
            metadata={"outcome": "succeeded"},
        )
    return JsonResponse({"detail": "Signed out."})
