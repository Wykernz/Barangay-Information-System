"""Reject obvious unsafe configuration before a private HTTPS LAN rollout.

This does not prove certificate trust, network isolation, backups or device use.
No secret or environment value is printed.
"""

import os
from collections.abc import Mapping
from ipaddress import ip_address, ip_network
from pathlib import Path
from urllib.parse import urlparse

from dev import load_environment


def configuration_errors(values: Mapping[str, str]) -> list[str]:
    errors: list[str] = []
    if values.get("DJANGO_DEBUG", "").lower() != "false":
        errors.append("DJANGO_DEBUG must be false")
    if values.get("DJANGO_ENABLE_GIS", "").lower() != "true":
        errors.append("PostGIS must be enabled for the GIS deployment")
    if values.get("DJANGO_TRUST_PROXY_SSL_HEADER", "").lower() != "true":
        errors.append("Trusted HTTPS proxy header is not enabled")

    hosts = {
        host.strip().lower()
        for host in values.get("DJANGO_ALLOWED_HOSTS", "").split(",")
        if host.strip()
    }
    if not hosts or "*" in hosts or hosts <= {"localhost", "127.0.0.1", "[::1]"}:
        errors.append("Set explicit trusted LAN hosts without a wildcard")

    origin = values.get("BIMS_HTTPS_ORIGIN", "")
    try:
        parsed = urlparse(origin)
        origin_host = (parsed.hostname or "").lower()
        origin_port = parsed.port
    except ValueError:
        origin_host = ""
        origin_port = None
        parsed = urlparse("")
    if (
        parsed.scheme != "https"
        or not origin_host
        or origin_host in {"localhost", "127.0.0.1", "::1"}
        or origin_port is not None
        and not (1 <= origin_port <= 65535)
        or parsed.username
        or parsed.password
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
        or origin_host not in hosts
    ):
        errors.append("Set one HTTPS origin matching an allowed LAN host")

    bind = values.get("BIMS_LAN_BIND", "")
    private_ranges = (
        ip_network("10.0.0.0/8"),
        ip_network("172.16.0.0/12"),
        ip_network("192.168.0.0/16"),
        ip_network("fc00::/7"),
    )
    try:
        address = ip_address(bind)
        private_bind = any(address in network for network in private_ranges)
    except ValueError:
        private_bind = False
    if not private_bind:
        errors.append("Bind HTTPS ingress to one private LAN interface")
    ingress_host_matches = (
        bool(origin_host) and values.get("BIMS_LAN_HOST", "").lower() == origin_host
    )
    if not ingress_host_matches or origin_port not in {None, 443}:
        errors.append("Set ingress host to the HTTPS origin on port 443")

    for name, kind in (
        ("BIMS_TLS_CERT", "file"),
        ("BIMS_TLS_KEY", "file"),
        ("BIMS_FRONTEND_DIST", "directory"),
        ("BIMS_STATIC_ROOT", "directory"),
    ):
        path = Path(values.get(name, ""))
        exists = path.is_file() if kind == "file" else path.is_dir()
        if not path.is_absolute() or not exists:
            errors.append(f"Set an existing absolute {name} {kind} path")
    public_roots = [
        Path(values.get(name, "")).resolve()
        for name in ("BIMS_FRONTEND_DIST", "BIMS_STATIC_ROOT")
        if Path(values.get(name, "")).is_absolute()
    ]
    for name in ("BIMS_TLS_KEY", "PRIVATE_MEDIA_ROOT"):
        raw = values.get(name, "")
        if name == "PRIVATE_MEDIA_ROOT" and raw and not Path(raw).is_absolute():
            errors.append("Set an absolute PRIVATE_MEDIA_ROOT path")
        if (
            raw
            and Path(raw).is_absolute()
            and any(Path(raw).resolve().is_relative_to(root) for root in public_roots)
        ):
            errors.append(f"Keep {name} outside public asset directories")

    secret = values.get("DJANGO_SECRET_KEY", "")
    if len(secret) < 32 or "replace" in secret.lower():
        errors.append("Set a non-placeholder Django secret key")
    password = values.get("POSTGRES_PASSWORD", "")
    if not password or "replace" in password.lower():
        errors.append("Set a non-placeholder database password")
    return errors


if __name__ == "__main__":
    load_environment(Path(__file__).resolve().parent.parent / "backend" / ".env")
    failures = configuration_errors(os.environ)
    if failures:
        for failure in failures:
            print(f"FAIL: {failure}")
        raise SystemExit(1)
    print("PASS: static private HTTPS LAN configuration checks")
