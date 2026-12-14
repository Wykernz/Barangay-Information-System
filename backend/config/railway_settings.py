"""Railway-only settings; errors never contain configuration/credential values."""

import ipaddress
import os
import re
from urllib.parse import unquote, urlsplit

from .settings import *  # noqa: F403
from .settings import (
    DEBUG,
    GIS_ENABLED,
    MIDDLEWARE,
    RATE_LIMITS,
    SECRET_KEY,
    TRUST_PROXY_SSL_HEADER,
)

if DEBUG or not GIS_ENABLED or TRUST_PROXY_SSL_HEADER != "true":
    raise ValueError("Railway requires debug off, GIS and trusted edge HTTPS enabled")


def deployment_hosts(value: str) -> list[str]:
    """Accept explicit DNS names, IPv4 or bracketed IPv6 without ports."""
    hosts = [host.strip().lower() for host in value.split(",")]
    for host in hosts:
        valid = False
        if host.startswith("[") and host.endswith("]"):
            try:
                valid = "%" not in host and ipaddress.ip_address(host[1:-1]).version == 6
            except ValueError:
                valid = False
        elif host and len(host) <= 253:
            try:
                valid = ipaddress.ip_address(host).version == 4
            except ValueError:
                valid = not re.fullmatch(r"[\d.]+", host) and all(
                    re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
                    for label in host.split(".")
                )
        if not valid:
            raise ValueError("DJANGO_ALLOWED_HOSTS must contain explicit valid hosts without ports")
    return hosts


ALLOWED_HOSTS = deployment_hosts(os.environ.get("DJANGO_ALLOWED_HOSTS", ""))
if (
    len(SECRET_KEY) < 50
    or len(set(SECRET_KEY)) < 12
    or any(character.isspace() for character in SECRET_KEY)
    or any(
        marker in SECRET_KEY.lower()
        for marker in (
            "django-insecure-",
            "replace-with",
            "change-me",
            "changeme",
            "synthetic",
        )
    )
):
    raise ValueError("DJANGO_SECRET_KEY requires a strong independent random deployment secret")
if RATE_LIMITS["BACKEND"] != "redis" or not RATE_LIMITS["REDIS_URL"]:
    raise ValueError("Railway requires shared Redis")
if RATE_LIMITS["TRUSTED_PROXIES"]:
    raise ValueError("Railway client proxy trust is not yet approved")
if os.environ.get("PRIVATE_MEDIA_ROOT") != "/data/private-media":
    raise ValueError("Mount private storage at /data/private-media")

redis_url = urlsplit(RATE_LIMITS["REDIS_URL"])
if (
    redis_url.username != "bims"
    or not unquote(redis_url.password or "").strip()
    or re.search(r"%(?![0-9a-fA-F]{2})", redis_url.password or "")
):
    raise ValueError(
        "Railway requires the restricted bims Redis user and a nonempty encoded password"
    )

# This private path traverses existing security/session/authorization middleware;
# it is outside /api and Caddy denies all external access to it.
MIDDLEWARE = [*MIDDLEWARE, "common.deployment_health.DeploymentWorkerHealthMiddleware"]
SECURE_SSL_REDIRECT = True
SECURE_HSTS_SECONDS = 3600
SECURE_HSTS_INCLUDE_SUBDOMAINS = False
SECURE_HSTS_PRELOAD = False
