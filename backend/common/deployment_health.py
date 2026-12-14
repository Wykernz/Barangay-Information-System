"""Loopback-only worker response, enabled exclusively by Railway settings."""

from collections.abc import Callable

from django.http import HttpRequest, HttpResponse

WORKER_PATH = "/__deployment_worker_health__"
WORKER_BODY = b"bims-django-worker-ready-v1"


class DeploymentWorkerHealthMiddleware:
    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        if request.path_info != WORKER_PATH:
            return self.get_response(request)
        request.get_host()  # Preserve explicit Django host validation.
        if request.META.get("REMOTE_ADDR") != "127.0.0.1" or request.method != "GET":
            return HttpResponse(status=404)
        response = HttpResponse(WORKER_BODY, content_type="text/plain")
        response["Cache-Control"] = "private, no-store"
        return response
