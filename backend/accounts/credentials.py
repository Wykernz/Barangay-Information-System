"""Temporary credential issuance and password changes using existing sessions."""

import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import update_session_auth_hash
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import HttpRequest, JsonResponse
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables
from rest_framework.exceptions import PermissionDenied

from audit.services import record_event

from .admin_services import _lock_administration, _require_actor, _target
from .capabilities import Capability, Role
from .mfa import MFAUnavailable, decrypt_secret
from .models import AccountAuthorization, AdministratorMFA, User
from .session_security import (
    SESSION_REVISION_KEY,
    administrator_mfa_is_valid,
    bind_authorization_session,
)


def temporary_password_expired(user: User) -> bool:
    return bool(
        user.password_change_required
        and (
            user.temporary_password_expires_at is None
            or user.temporary_password_expires_at <= timezone.now()
        )
    )


def _require_issuer(request: HttpRequest) -> None:
    if (
        not request.user.is_authenticated
        or request.user.password_change_required
        or not administrator_mfa_is_valid(request)
    ):
        raise PermissionDenied("Verified administrator required.")
    _require_actor(request.user, Capability.ACCOUNT_RECOVER)


@sensitive_variables("password")
@transaction.atomic
def issue_temporary_password(*, request: HttpRequest, account_id: int) -> str:
    """Disclose once to a verified administrator; never persist plaintext.

    Existing target MFA is mandatory for administrator recovery and is untouched.
    The caller must deliver the result only through a private no-store response.
    """
    _lock_administration()
    _require_issuer(request)
    user, state = _target(request.user, account_id)
    if not user.is_active and not state.initial_activation_pending:
        raise PermissionDenied("Inactive account requires reviewed activation.")
    if user.groups.exists() or user.user_permissions.exists():
        raise ValidationError("Legacy permissions require reviewed migration.")
    if state.role == Role.SYSTEM_ADMIN:
        credential = (
            AdministratorMFA.objects.select_for_update()
            .filter(
                authorization=state,
                confirmed_at__isnull=False,
            )
            .first()
        )
        if credential is None:
            raise PermissionDenied("Administrator recovery requires operator review.")
        try:
            decrypt_secret(state.pk, credential.encrypted_secret)
        except MFAUnavailable:
            raise PermissionDenied("Administrator recovery unavailable.") from None
    password = secrets.token_urlsafe(32)
    now = timezone.now()
    user.set_password(password)
    user.password_change_required = True
    user.temporary_password_issued_at = now
    user.temporary_password_expires_at = now + timedelta(
        seconds=settings.TEMPORARY_PASSWORD_SECONDS,
    )
    initial_activation = not user.is_active
    user.is_active = True
    user.save(
        update_fields=[
            "password",
            "is_active",
            "password_change_required",
            "temporary_password_issued_at",
            "temporary_password_expires_at",
        ]
    )
    state.revision += 1
    state.initial_activation_pending = False
    state.save(update_fields=["revision", "initial_activation_pending"])
    record_event(
        action="accounts.temporary_password_issued",
        target=user,
        actor=request.user,
        metadata={"purpose": "initial_activation" if initial_activation else "active_recovery"},
    )
    return password


@sensitive_variables("current_password", "new_password")
@transaction.atomic
def change_password(
    *,
    request: HttpRequest,
    current_password: str,
    new_password: str,
) -> None:
    """Recheck fresh locked state, invalidate all old sessions and rotate this one."""
    _lock_administration()
    if not request.user.is_authenticated:
        raise PermissionDenied("Sign in required.")
    user = User.objects.select_for_update().get(pk=request.user.pk)
    state = AccountAuthorization.objects.select_for_update().filter(account=user).first()
    if (
        not user.is_active
        or user.password != request.user.password
        or (state and request.session.get(SESSION_REVISION_KEY) != state.revision)
        or temporary_password_expired(user)
    ):
        raise PermissionDenied("Session or temporary credential expired. Sign in again.")
    if state and state.role == Role.SYSTEM_ADMIN and not administrator_mfa_is_valid(request):
        raise PermissionDenied("Administrator MFA verification required.")
    if (
        not isinstance(current_password, str)
        or not isinstance(new_password, str)
        or not 1 <= len(current_password) <= 1024
        or not 1 <= len(new_password) <= 1024
    ):
        raise ValidationError("Invalid password request.")
    try:
        current_password.encode("utf-8")
        new_password.encode("utf-8")
    except UnicodeEncodeError:
        raise ValidationError("Invalid password request.") from None
    if not user.check_password(current_password):
        raise ValidationError("Current password is incorrect.")
    if user.check_password(new_password):
        raise ValidationError("Choose a different password.")
    validate_password(new_password, user=user)
    user.set_password(new_password)
    user.password_change_required = False
    user.temporary_password_issued_at = None
    user.temporary_password_expires_at = None
    user.password_changed_at = timezone.now()
    user.save(
        update_fields=[
            "password",
            "password_change_required",
            "temporary_password_issued_at",
            "temporary_password_expires_at",
            "password_changed_at",
        ]
    )
    if state:
        state.revision += 1
        state.save(update_fields=["revision"])
    record_event(action="accounts.password_changed", target=user, actor=user)

    # Session rotation participates in the same database transaction. The view
    # returns success only after commit; no later operation may change credentials.
    update_session_auth_hash(request, user)
    request.user = user
    bind_authorization_session(request)


class CredentialRestrictionMiddleware:
    """Exact allowlist before managed/legacy workspaces, including direct URLs."""

    ALLOWED = frozenset(
        {
            ("GET", "/api/v1/session/"),
            ("GET", "/api/v1/auth/csrf/"),
            ("POST", "/api/v1/auth/logout/"),
            ("POST", "/api/v1/auth/password-change/"),
            ("GET", "/api/v1/administration/mfa/status/"),
            ("POST", "/api/v1/administration/mfa/verify/"),
        }
    )

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.user.is_authenticated and request.user.password_change_required:
            allowed = (request.method, request.path_info) in self.ALLOWED
            expired = temporary_password_expired(request.user)
            if not allowed or (
                expired
                and request.path_info
                not in {
                    "/api/v1/session/",
                    "/api/v1/auth/csrf/",
                    "/api/v1/auth/logout/",
                }
            ):
                response = JsonResponse(
                    {
                        "detail": "Password change required."
                        if not expired
                        else "Temporary credential expired. Contact your administrator.",
                        "code": "password_change_required",
                    },
                    status=403,
                )
                response["Cache-Control"] = "private, no-store"
                return response
        return self.get_response(request)
