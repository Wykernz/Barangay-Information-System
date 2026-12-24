"""Temporary credential issuance and password changes using existing sessions."""

import re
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

from .admin_services import (
    _lock_administration,
    _protect_last_admin,
    _require_actor,
    _target,
)
from .capabilities import Capability, Role
from .lifecycle import (
    authenticated_access_allowed,
    require_ordinary_recovery_eligibility,
)
from .mfa import (
    MFAUnavailable,
    decrypt_secret,
    verify_administrator_code,
)
from .models import AccountAuthorization, AdministratorMFA, User
from .reactivation_audit import ReactivationDenied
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
    if state.provisioning_origin == "administrator_identity" and user.password_changed_at is None:
        raise PermissionDenied("Dedicated administrator credential issuance required.")

    return _issue_locked_password(request=request, user=user, state=state)


@sensitive_variables()
def _issue_locked_password(*, request, user, state):
    """Internal issuance helper; caller holds lock and authorizes operation."""
    require_ordinary_recovery_eligibility(user, state)
    if user.groups.exists() or user.user_permissions.exists():
        raise ValidationError("Legacy permissions require reviewed migration.")
    if state.role == Role.SYSTEM_ADMIN:
        from .administrator_identities import pending_administrator_identity

        if (
            state.provisioning_origin == "administrator_identity"
            and state.initial_activation_pending
            and not pending_administrator_identity(user, state)
        ):
            raise PermissionDenied("Administrator onboarding requires review.")

        if state.revision >= 9223372036854775807:
            raise PermissionDenied("Authorization revision unavailable.")

        _protect_last_admin(user, state)

        credential = (
            AdministratorMFA.objects.select_for_update()
            .filter(
                authorization=state,
                confirmed_at__isnull=False,
                last_accepted_step__isnull=False,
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


@sensitive_variables()
@transaction.atomic
def issue_administrator_credentials(*, request, account_id, reason, code, expected_revision):
    from .administrator_identities import administrator_credential_eligible
    from .administrator_onboarding_audit import AdministratorOnboardingDenied
    from .staff_identities import validate_revision

    _lock_administration()
    _require_issuer(request)

    reason = validate_reactivation_input(
        reason=reason,
        code=code,
        review_confirmed=True,
    )
    revision = validate_revision(expected_revision)

    try:
        user, state = _target(request.user, account_id)
    except (ValidationError, PermissionDenied):
        raise AdministratorOnboardingDenied("target_unavailable") from None

    if state.role != Role.SYSTEM_ADMIN:
        raise AdministratorOnboardingDenied("target_unavailable")

    if not administrator_credential_eligible(user, state):
        raise AdministratorOnboardingDenied("target_ineligible", target=user)

    if state.revision != revision:
        raise AdministratorOnboardingDenied("stale_revision", target=user)

    if not verify_administrator_code(
        account_id=request.user.pk,
        revision=request.session.get(SESSION_REVISION_KEY),
        code=code,
    ):
        raise AdministratorOnboardingDenied("mfa_rejected", target=user)

    previous_revision = state.revision

    password = _issue_locked_password(
        request=request,
        user=user,
        state=state,
    )

    record_event(
        action="accounts.admin.administrator_credentials_issued",
        target=user,
        actor=request.user,
        metadata={
            "reason": reason,
            "previous_revision": previous_revision,
            "revision": state.revision,
            "outcome": "success",
        },
    )

    return password


@sensitive_variables("code", "reason")
def validate_reactivation_input(*, reason, code, review_confirmed):
    if not isinstance(reason, str):
        raise ValidationError("Invalid reactivation justification.")

    reason = reason.strip()

    if not 10 <= len(reason) <= 500:
        raise ValidationError("Invalid reactivation justification.")

    try:
        reason.encode("utf-8")
    except UnicodeEncodeError:
        raise ValidationError("Invalid reactivation justification.") from None

    if any(ord(character) < 32 or ord(character) == 127 for character in reason):
        raise ValidationError("Invalid reactivation justification.")

    if not isinstance(code, str) or re.fullmatch(r"[0-9]{6}", code) is None:
        raise ValidationError("Invalid authenticator code.")

    if review_confirmed is not True:
        raise ValidationError("Account eligibility review is required.")

    return reason


def account_reactivation_eligible(user, state) -> bool:
    """Shared eligibility policy; mutations must still lock and authorize."""
    if (
        state is None
        or user.is_active
        or user.is_staff
        or user.is_superuser
        or state.initial_activation_pending
        or state.role
        not in {
            Role.BARANGAY_ADMIN,
            Role.BARANGAY_STAFF,
            Role.HEALTH_WORKER,
        }
    ):
        return False

    valid_classification = (
        state.inactive_reason in {"deactivated", "role_changed"}
        and state.inactive_since is not None
    ) or (state.inactive_reason == "review_required" and state.inactive_since is None)

    return (
        valid_classification
        and not user.groups.exists()
        and not user.user_permissions.exists()
        and not AdministratorMFA.objects.filter(authorization=state).exists()
    )


@sensitive_variables()
@transaction.atomic
def reactivate_account(
    *,
    request: HttpRequest,
    account_id: int,
    reason: str,
    code: str,
    review_confirmed: bool,
) -> str:
    """Reactivate reviewed operational staff using fresh administrator MFA."""
    _lock_administration()
    _require_issuer(request)

    reason = validate_reactivation_input(
        reason=reason,
        code=code,
        review_confirmed=review_confirmed,
    )

    try:
        user, state = _target(request.user, account_id)
    except (ValidationError, PermissionDenied):
        raise ReactivationDenied("target_unavailable") from None

    if not account_reactivation_eligible(user, state):
        raise ReactivationDenied("target_ineligible", target=user)

    if not verify_administrator_code(
        account_id=request.user.pk,
        revision=request.session.get(SESSION_REVISION_KEY),
        code=code,
    ):
        raise ReactivationDenied("mfa_rejected", target=user)

    previous_reason = state.inactive_reason
    previous_revision = state.revision

    removed_grants, _ = state.capability_grants.all().delete()

    password = secrets.token_urlsafe(32)
    now = timezone.now()

    user.set_password(password)
    user.is_active = True
    user.password_change_required = True
    user.temporary_password_issued_at = now
    user.temporary_password_expires_at = now + timedelta(
        seconds=settings.TEMPORARY_PASSWORD_SECONDS,
    )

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
    state.inactive_reason = None
    state.inactive_since = None

    state.save(
        update_fields=[
            "revision",
            "initial_activation_pending",
            "inactive_reason",
            "inactive_since",
        ]
    )

    record_event(
        action="accounts.admin.reactivate",
        target=user,
        actor=request.user,
        metadata={
            "reason": reason,
            "outcome": "success",
            "previous_inactive_reason": previous_reason,
            "previous_revision": previous_revision,
            "revision": state.revision,
            "role": state.role,
            "removed_grants": removed_grants,
            "review_confirmed": True,
        },
    )

    record_event(
        action="accounts.temporary_password_issued",
        target=user,
        actor=request.user,
        metadata={"purpose": "controlled_reactivation"},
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
        or (state is not None and not authenticated_access_allowed(user, state))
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
