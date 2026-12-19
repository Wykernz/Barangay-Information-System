"""Fail-closed isolation during authorization migration."""

from django.http import JsonResponse

from .capabilities import Role
from .models import AccountAuthorization


class ManagedAccountIsolationMiddleware:
    """Keep managed accounts away from legacy operational endpoints."""

    SHARED_PATHS = frozenset(
        {
            "/api/v1/readiness/",
            "/api/v1/session/",
            "/api/v1/auth/csrf/",
            "/api/v1/auth/login/",
            "/api/v1/auth/logout/",
            "/api/v1/auth/password-change/",
        }
    )

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        user = request.user

        if not user.is_authenticated:
            return self.get_response(request)

        state = (
            AccountAuthorization.objects.filter(
                account_id=user.pk,
            )
            .values("role")
            .first()
        )

        if state is None:
            return self.get_response(request)

        if request.path_info in self.SHARED_PATHS:
            return self.get_response(request)

        if state["role"] == Role.SYSTEM_ADMIN and request.path_info.startswith(
            "/api/v1/administration/"
        ):
            return self.get_response(request)

        response = JsonResponse(
            {"detail": ("This workspace is unavailable for your account.")},
            status=403,
        )

        response["Cache-Control"] = "private, no-store"

        return response
