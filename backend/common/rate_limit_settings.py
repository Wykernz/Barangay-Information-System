"""Validated SEC-01 configuration, kept separate from database configuration."""

import ipaddress
from collections.abc import Mapping
from urllib.parse import urlsplit


def load_rate_limits(environment: Mapping[str, str], *, debug: bool) -> dict:
    def integer(name: str, default: int, maximum: int = 100000) -> int:
        value = environment.get(name, str(default))
        if not value.isascii() or not value.isdecimal() or not 1 <= int(value) <= maximum:
            raise ValueError(f"{name} must be an integer from 1 to {maximum}")
        return int(value)

    backend = environment.get("BIMS_RATE_LIMIT_BACKEND", "local" if debug else "redis")
    if backend not in {"local", "redis"}:
        raise ValueError("BIMS_RATE_LIMIT_BACKEND must be local or redis")
    if backend == "local" and not debug:
        raise ValueError("Local rate limiting requires DJANGO_DEBUG=true; never use in production")
    url = environment.get("BIMS_RATE_LIMIT_REDIS_URL", "")
    if url:
        parsed = urlsplit(url)
        if parsed.scheme not in {"redis", "rediss"} or not parsed.hostname:
            raise ValueError("BIMS_RATE_LIMIT_REDIS_URL must be a Redis URL")
        if parsed.query or parsed.fragment:
            raise ValueError("Redis URL query options and fragments are not supported")
        try:
            parsed.port
        except ValueError as error:
            raise ValueError("Invalid Redis port") from error
    proxies = []
    for cidr in environment.get("BIMS_RATE_LIMIT_TRUSTED_PROXIES", "").split(","):
        if cidr.strip():
            proxies.append(ipaddress.ip_network(cidr.strip(), strict=True))
    return {
        "BACKEND": backend,
        "REDIS_URL": url,
        "TRUSTED_PROXIES": tuple(proxies),
        "WINDOW_SECONDS": integer("BIMS_RATE_LIMIT_WINDOW_SECONDS", 60, 3600),
        "LOCAL_MAX_KEYS": integer("BIMS_RATE_LIMIT_LOCAL_MAX_KEYS", 10000, 1000000),
        "LIMITS": {
            scope: integer(f"BIMS_RATE_LIMIT_{scope.upper()}", default)
            for scope, default in {
                "login_account": 5,
                "login_ip": 60,
                "mfa_account": 5,
                "mfa_ip": 30,
                "password_change_account": 5,
                "password_change_ip": 30,
                "anonymous": 30,
                "authenticated": 300,
                "write": 60,
                "report": 10,
                "photo": 10,
                "gis": 60,
            }.items()
        },
    }
