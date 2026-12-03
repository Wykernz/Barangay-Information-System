"""Synthetic checks for production configuration preflight."""

import runpy
from pathlib import Path
from unittest.mock import patch

import pytest
from check_lan_readiness import configuration_errors

SETTINGS = Path(__file__).resolve().parent.parent / "backend" / "config" / "settings.py"


def valid_values() -> dict[str, str]:
    return {
        "DJANGO_DEBUG": "false",
        "DJANGO_ENABLE_GIS": "true",
        "DJANGO_TRUST_PROXY_SSL_HEADER": "true",
        "DJANGO_ALLOWED_HOSTS": "bims.internal.example,localhost",
        "BIMS_HTTPS_ORIGIN": "https://bims.internal.example",
        "DJANGO_SECRET_KEY": "synthetic-only-key-with-at-least-32-characters",
        "POSTGRES_PASSWORD": "synthetic-only-password",
        "POSTGRES_DB": "synthetic_db",
        "POSTGRES_USER": "synthetic_user",
    }


def test_trusted_private_https_configuration_passes_static_checks():
    assert configuration_errors(valid_values()) == []


def test_development_defaults_and_placeholders_fail_without_leaking_values():
    values = valid_values() | {
        "DJANGO_DEBUG": "true",
        "DJANGO_ENABLE_GIS": "false",
        "DJANGO_TRUST_PROXY_SSL_HEADER": "false",
        "DJANGO_ALLOWED_HOSTS": "*",
        "BIMS_HTTPS_ORIGIN": "http://localhost:8000",
        "DJANGO_SECRET_KEY": "replace-with-secret",
        "POSTGRES_PASSWORD": "replace-locally",
    }
    errors = configuration_errors(values)
    assert len(errors) == 7
    assert all("replace" not in error and "synthetic" not in error for error in errors)


def test_malformed_origin_is_reported_without_crashing():
    values = valid_values()
    values["BIMS_HTTPS_ORIGIN"] = "https://[broken:port"
    assert configuration_errors(values) == [
        "Set one HTTPS origin matching an allowed LAN host"
    ]


def test_proxy_header_trust_is_opt_in_and_invalid_values_fail():
    values = valid_values()
    with patch.dict("os.environ", values, clear=True):
        enabled = runpy.run_path(str(SETTINGS))
    assert enabled["SECURE_PROXY_SSL_HEADER"] == ("HTTP_X_FORWARDED_PROTO", "https")

    values["DJANGO_TRUST_PROXY_SSL_HEADER"] = "false"
    with patch.dict("os.environ", values, clear=True):
        disabled = runpy.run_path(str(SETTINGS))
    assert "SECURE_PROXY_SSL_HEADER" not in disabled

    values["DJANGO_TRUST_PROXY_SSL_HEADER"] = "invalid"
    with patch.dict("os.environ", values, clear=True), pytest.raises(ValueError):
        runpy.run_path(str(SETTINGS))
