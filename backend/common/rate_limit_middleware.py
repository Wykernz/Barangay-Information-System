"""Common Django/DRF session API admission before any operational view runs."""

import ipaddress
import re
from collections.abc import Callable

from django.conf import settings
from django.http import HttpRequest, HttpResponse, JsonResponse

from .rate_limits import Budget, LimiterUnavailable, consume, rejection

REPORT_PATHS = {
    "/api/v1/overview/",
    "/api/v1/housing-locations/registry-breakdown/",
    "/api/v1/housing-locations/property-summary/",
}
AUTH_PATHS = {"/api/v1/auth/login/", "/api/v1/auth/logout/", "/api/v1/auth/csrf/"}


def client_ip(request: HttpRequest) -> str:
    peer = ipaddress.ip_address(request.META.get("REMOTE_ADDR", ""))
    trusted = settings.RATE_LIMITS["TRUSTED_PROXIES"]
    if any(peer in network for network in trusted):
        # Exactly one private ingress must OVERWRITE XFF with its socket peer.
        # Reject lists/malformed/missing values rather than choosing attacker data.
        return str(ipaddress.ip_address(request.META.get("HTTP_X_FORWARDED_FOR", "")))
    # Forwarded, X-Real-IP and XFF from any other peer are ignored entirely.
    return str(peer)


def operation_scopes(path: str, method: str) -> list[str]:
    if method in {"GET", "HEAD"}:
        return ["report"] if path in REPORT_PATHS else []
    if method not in {"POST", "PUT", "PATCH", "DELETE"} or path in AUTH_PATHS:
        return []
    scopes = ["write"]
    if path.startswith("/api/v1/housing-locations/") or re.fullmatch(
        r"/api/v1/gis/households/[^/]+/location/",
        path,
    ):
        scopes.append("gis")
    return scopes


class ApiRateLimitMiddleware:
    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def process_view(self, request, view_func, view_args, view_kwargs):
        if not request.path_info.startswith("/api/v1/"):
            return None
        try:
            request.rate_limit_ip = client_ip(request)
        except ValueError:
            return JsonResponse({"detail": "Invalid client address."}, status=400)
        if request.user.is_authenticated:
            identity = str(request.user.pk)
            budgets = [Budget("authenticated", identity)]
            budgets += [
                Budget(scope, identity)
                for scope in operation_scopes(request.path_info, request.method)
            ]
        else:
            # Login's independent IP budget is deliberately higher for offices.
            # Its view applies both login budgets after CSRF/payload validation.
            if request.path_info == "/api/v1/auth/login/" and request.method == "POST":
                return None
            budgets = [Budget("anonymous", request.rate_limit_ip)]
        try:
            wait = consume(budgets)
        except LimiterUnavailable:
            return rejection()
        return rejection(wait) if wait else None

    def __call__(self, request: HttpRequest) -> HttpResponse:
        return self.get_response(request)
