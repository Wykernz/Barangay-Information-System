"""Native PostgreSQL snapshot acceptance for the protected GIS breakdown."""

from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import pytest
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import connections
from rest_framework.test import APIClient

from households.models import Household

from .dashboard import _counted

pytestmark = [
    pytest.mark.skipif(not settings.GIS_ENABLED, reason="Requires native GIS runtime"),
]


def _create_concurrent_household() -> None:
    try:
        Household.objects.create(label="Synthetic concurrent household", purok_sitio="Purok 9")
    finally:
        connections.close_all()


def test_registry_breakdown_uses_one_read_only_snapshot_across_queries(
    django_db_setup, django_db_blocker
):
    # The native runner uses a disposable database. Avoid TransactionTestCase's
    # truncate teardown, which the protected GIS tables correctly reject.
    with django_db_blocker.unblock():
        actor = get_user_model().objects.create_superuser(username="synthetic-snapshot-admin")
        client = APIClient()
        client.force_authenticate(actor)
        first_count = True

        def count_with_concurrent_write(queryset, field):
            nonlocal first_count
            if first_count:
                first_count = False
                with ThreadPoolExecutor(max_workers=1) as pool:
                    pool.submit(_create_concurrent_household).result(timeout=10)
            return _counted(queryset, field)

        try:
            with patch("gis.dashboard._counted", side_effect=count_with_concurrent_write):
                response = client.get("/api/v1/housing-locations/registry-breakdown/")

            assert response.status_code == 200
            assert response.data["snapshot_consistent"] is True
            assert response.data["household_puroks"] == {}
            assert Household.objects.filter(label="Synthetic concurrent household").count() == 1
        finally:
            Household.objects.filter(label="Synthetic concurrent household").delete()
            actor.delete()
