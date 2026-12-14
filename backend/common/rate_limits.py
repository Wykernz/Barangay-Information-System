"""Atomic fixed windows. Redis is mandatory outside explicit DEBUG local mode.

Counters include rejected attempts but saturate at their limit. Denied attempts
never extend expiry. All windows start at the first attempt, not wall-clock bins.
"""

import hashlib
import hmac
import logging
import math
import threading
import time
from dataclasses import dataclass
from functools import lru_cache

from django.conf import settings
from django.core.cache import caches
from django.http import JsonResponse

logger = logging.getLogger(__name__)
_local_lock = threading.Lock()

# One EVAL covers every scope, with expiry assigned in the same atomic execution.
# Keys share a Redis Cluster hash tag, but this adapter targets a single primary.
LUA = """
local wait = 0
for i, key in ipairs(KEYS) do
    local limit = tonumber(ARGV[i + 1])
    local count = tonumber(redis.call('GET', key) or '0')
    local ttl = redis.call('PTTL', key)
    if ttl == -2 then
        count = 0
        redis.call('SET', key, 1, 'PX', ARGV[1])
    else
        if ttl == -1 then
            redis.call('PEXPIRE', key, ARGV[1])
            ttl = tonumber(ARGV[1])
        end
        if count >= limit then
            wait = math.max(wait, ttl, 1)
        else
            redis.call('INCR', key)
        end
    end
end
return wait
"""


class LimiterUnavailable(Exception):
    """Protection cannot safely determine admission; no operation may execute."""


@dataclass(frozen=True)
class Budget:
    scope: str
    identity: str


def private_key(budget: Budget) -> str:
    message = f"{budget.scope}\0{budget.identity}".encode()
    digest = hmac.new(settings.SECRET_KEY.encode(), message, hashlib.sha256).hexdigest()
    return f"bims:{{sec01}}:v1:{budget.scope}:{digest}"


@lru_cache(maxsize=4)
def redis_client(url: str):
    # Optional production dependency; no Redis infrastructure is installed here.
    from redis import Redis
    from redis.backoff import NoBackoff
    from redis.retry import Retry

    return Redis.from_url(
        url,
        socket_connect_timeout=1,
        socket_timeout=1,
        retry=Retry(NoBackoff(), 0),
        max_connections=32,
    )


def local_consume(keys: list[str], limits: list[int], window: int, maximum: int) -> int:
    """Single process only. One cache entry allows existing cache.clear isolation.

    Never evict live entries to admit new identities: capacity exhaustion fails
    closed. The cache must be Django's LocMemCache, not an arbitrary backend.
    """
    from django.core.cache.backends.locmem import LocMemCache

    local_cache = caches["default"]
    if not isinstance(local_cache, LocMemCache):
        raise LimiterUnavailable
    with _local_lock:
        now = time.monotonic()
        entries = local_cache.get("sec01-local-counters", {})
        entries = {key: value for key, value in entries.items() if value[1] > now}
        if len(entries) + sum(key not in entries for key in keys) > maximum:
            raise LimiterUnavailable
        wait = 0.0
        for key, limit in zip(keys, limits, strict=True):
            count, expiry = entries.get(key, (0, now + window))
            if count >= limit:
                wait = max(wait, expiry - now)
            else:
                entries[key] = (count + 1, expiry)
        local_cache.set("sec01-local-counters", entries, timeout=window)
        return math.ceil(wait)


def consume(budgets: list[Budget]) -> int:
    """Return whole seconds until all exhausted budgets permit another attempt."""
    config = settings.RATE_LIMITS
    keys = [private_key(budget) for budget in budgets]
    limits = [config["LIMITS"][budget.scope] for budget in budgets]
    try:
        if config["BACKEND"] == "local":
            return local_consume(
                keys,
                limits,
                config["WINDOW_SECONDS"],
                config["LOCAL_MAX_KEYS"],
            )
        if not config["REDIS_URL"]:
            raise LimiterUnavailable
        milliseconds = redis_client(config["REDIS_URL"]).eval(
            LUA,
            len(keys),
            *keys,
            config["WINDOW_SECONDS"] * 1000,
            *limits,
        )
        return math.ceil(int(milliseconds) / 1000)
    except LimiterUnavailable:
        raise
    except Exception:
        # Never log raw identifiers, Redis URLs, passwords or exception payloads.
        logger.error("SEC-01 counter backend unavailable")
        raise LimiterUnavailable from None


def rejection(wait: int = 0) -> JsonResponse:
    response = JsonResponse(
        {"detail": "Try again later." if wait else "Service temporarily unavailable."},
        status=429 if wait else 503,
    )
    # A cache outage has no knowable recovery time: do not invent Retry-After.
    if wait:
        response["Retry-After"] = str(wait)
    response["Cache-Control"] = "private, no-store"
    return response
