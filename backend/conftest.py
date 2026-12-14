"""Isolate SEC-01 counters per synthetic test, including native DEBUG=false runs."""

import pytest
from django.core.cache import cache

from common.rate_limit_settings import load_rate_limits


@pytest.fixture(autouse=True)
def isolated_rate_limits(settings):
    # Explicit test-only configuration, not inferred or enabled by runtime code.
    settings.RATE_LIMITS = load_rate_limits({}, debug=True)
    cache.clear()
    yield
    cache.clear()
