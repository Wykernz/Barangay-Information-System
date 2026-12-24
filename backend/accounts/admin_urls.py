"""Dedicated administrator routes."""

from django.urls import include, path
from rest_framework.routers import SimpleRouter

from .admin_api import (
    AdministratorAccountViewSet,
    AdministratorOverview,
)
from .mfa_views import administrator_mfa_status, administrator_mfa_verify

router = SimpleRouter()

router.register(
    "accounts",
    AdministratorAccountViewSet,
    basename="administration-account",
)

urlpatterns = [
    path("mfa/status/", administrator_mfa_status),
    path("mfa/verify/", administrator_mfa_verify),
    path("overview/", AdministratorOverview.as_view()),
    path("", include(router.urls)),
]
