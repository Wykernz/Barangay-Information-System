"""Additional upload admission after DRF authentication, CSRF and permissions."""

from rest_framework.exceptions import APIException, Throttled
from rest_framework.throttling import BaseThrottle

from .rate_limits import Budget, LimiterUnavailable, consume


class CounterUnavailable(APIException):
    status_code = 503
    default_detail = "Service temporarily unavailable."


class PhotographThrottle(BaseThrottle):
    def allow_request(self, request, view) -> bool:
        if (
            request.user.is_authenticated
            and request.path.startswith("/api/v1/residents/")
            and request.method in {"POST", "PUT", "PATCH"}
            and "photo" in request.FILES
        ):
            try:
                wait = consume([Budget("photo", str(request.user.pk))])
            except LimiterUnavailable:
                raise CounterUnavailable from None
            if wait:
                raise Throttled(wait=wait, detail="Try again later.")
        return True
