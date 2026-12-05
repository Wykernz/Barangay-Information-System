import pytest
from django.http import HttpResponse
from django.test import RequestFactory

from .middleware import PrivateApiCacheMiddleware


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/session/",
        "/api/v1/residents/",
        "/api/v1/households/",
        "/api/v1/families/",
        "/api/v1/gis/config/",
        "/api/v1/health/assessments/",
    ],
)
@pytest.mark.parametrize("status", [200, 403, 500])
def test_api_responses_are_private_no_store_even_on_errors(path, status):
    response = HttpResponse("Synthetic response", status=status)
    response["Cache-Control"] = "public, max-age=3600"
    middleware = PrivateApiCacheMiddleware(lambda request: response)
    result = middleware(RequestFactory().get(path))
    assert result["Cache-Control"] == "private, no-store"
    assert "Cookie" in result["Vary"]


def test_public_static_shell_cache_policy_is_unchanged():
    response = HttpResponse("Synthetic public shell")
    response["Cache-Control"] = "public, max-age=600"
    result = PrivateApiCacheMiddleware(lambda request: response)(
        RequestFactory().get("/manifest.webmanifest")
    )
    assert result["Cache-Control"] == "public, max-age=600"
