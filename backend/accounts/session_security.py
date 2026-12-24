"""Authorization revision binding for authenticated sessions."""

import hashlib
from time import time

from django.contrib.auth import logout
from django.http import JsonResponse

from .capabilities import Role
from .lifecycle import authenticated_lifecycle_filters
from .mfa import MFAUnavailable, decrypt_secret
from .models import AccountAuthorization, AdministratorMFA

SESSION_REVISION_KEY = "bims_authorization_revision"
MFA_SESSION_KEY = "bims_administrator_mfa"
MFA_CHALLENGE_KEY = "bims_administrator_challenge"
MFA_CHALLENGE_SECONDS = 300
MFA_VERIFIED_SECONDS = 1800


def _timestamp_is_current(value, lifetime):
    if type(value) is not int:
        return False

    return 0 <= int(time()) - value < lifetime


def administrator_challenge_is_valid(request):
    return authorization_session_is_valid(request) and _timestamp_is_current(
        request.session.get(MFA_CHALLENGE_KEY),
        MFA_CHALLENGE_SECONDS,
    )


def _credential_fingerprint(request):
    credential = AdministratorMFA.objects.filter(
        authorization__account_id=request.user.pk,
        authorization__account__is_active=True,
        authorization__initial_activation_pending=False,
        authorization__inactive_reason__isnull=True,
        authorization__inactive_since__isnull=True,
        authorization__role=Role.SYSTEM_ADMIN,
        authorization__revision=request.session.get(SESSION_REVISION_KEY),
        confirmed_at__isnull=False,
        last_accepted_step__isnull=False,
        recovery_requested_at__isnull=True,
    ).first()

    if credential is None:
        return None

    try:
        decrypt_secret(
            credential.authorization_id,
            credential.encrypted_secret,
        )
    except MFAUnavailable:
        return None

    return hashlib.sha256(
        str(credential.pk).encode("ascii") + b":" + bytes(credential.encrypted_secret)
    ).hexdigest()


def bind_authorization_session(request):
    """Bind a newly authenticated session to current authorization."""
    request.session.pop(MFA_SESSION_KEY, None)
    request.session.pop(MFA_CHALLENGE_KEY, None)
    request.session.pop("bims_admin_mfa_verified", None)
    if not request.user.is_authenticated:
        raise ValueError("Authenticated account required.")

    state = (
        AccountAuthorization.objects.filter(
            account_id=request.user.pk,
            **authenticated_lifecycle_filters(),
        )
        .values("revision", "role")
        .first()
    )

    if state is None:
        request.session.pop(SESSION_REVISION_KEY, None)
        return False

    request.session.cycle_key()
    request.session[SESSION_REVISION_KEY] = state["revision"]

    if state["role"] == Role.SYSTEM_ADMIN:
        request.session[MFA_CHALLENGE_KEY] = int(time())

    return True


def authorization_session_is_valid(request):
    """Reject missing, malformed or outdated revision bindings."""
    user = request.user

    if not user.is_authenticated or not user.is_active:
        return False

    revision = request.session.get(SESSION_REVISION_KEY)

    if type(revision) is not int or revision < 1:
        return False

    return AccountAuthorization.objects.filter(
        account_id=user.pk,
        revision=revision,
        **authenticated_lifecycle_filters(),
    ).exists()


def administrator_mfa_is_valid(request):
    """Require current account-bound MFA verification."""
    if not authorization_session_is_valid(request):
        return False

    binding = request.session.get(MFA_SESSION_KEY)

    if not isinstance(binding, dict):
        return False

    if set(binding) != {"account_id", "revision", "verified_at", "credential"}:
        return False

    if type(binding["account_id"]) is not int:
        return False

    if type(binding["revision"]) is not int:
        return False

    if binding["account_id"] != request.user.pk:
        return False

    if binding["revision"] != request.session.get(SESSION_REVISION_KEY):
        return False

    if not _timestamp_is_current(binding["verified_at"], MFA_VERIFIED_SECONDS):
        return False

    fingerprint = _credential_fingerprint(request)

    return fingerprint is not None and binding["credential"] == fingerprint


def bind_administrator_mfa(request):
    """Bind a successfully verified MFA challenge to this session."""
    if not administrator_challenge_is_valid(request):
        raise MFAUnavailable("Current administrator challenge required.")

    fingerprint = _credential_fingerprint(request)

    if fingerprint is None:
        raise MFAUnavailable("Current authenticator required.")

    request.session.cycle_key()
    request.session.pop(MFA_CHALLENGE_KEY, None)
    request.session.pop("bims_admin_mfa_verified", None)
    request.session[MFA_SESSION_KEY] = {
        "account_id": request.user.pk,
        "revision": request.session[SESSION_REVISION_KEY],
        "verified_at": int(time()),
        "credential": fingerprint,
    }


class AuthorizationSessionMiddleware:
    """Invalidate stale sessions belonging to capability-managed accounts.

    Legacy accounts remain unchanged until reviewed migration.
    Do not register this middleware before login integration.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        user = request.user

        if user.is_authenticated:
            managed = AccountAuthorization.objects.filter(
                account_id=user.pk,
            ).exists()

            bound = SESSION_REVISION_KEY in request.session

            if (managed or bound) and not authorization_session_is_valid(request):
                logout(request)

                response = JsonResponse(
                    {"detail": "Session expired. Please sign in again."},
                    status=401,
                )
                response["Cache-Control"] = "private, no-store"
                return response

        return self.get_response(request)
