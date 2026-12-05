"""Synthetic checks for production configuration preflight."""

import runpy
from pathlib import Path
from unittest.mock import patch

import pytest
from check_lan_readiness import configuration_errors

SETTINGS = Path(__file__).resolve().parent.parent / "backend" / "config" / "settings.py"


def valid_values(tmp_path: Path) -> dict[str, str]:
    cert = tmp_path / "synthetic-cert.pem"
    key = tmp_path / "synthetic-key.pem"
    frontend = tmp_path / "dist"
    static = tmp_path / "staticfiles"
    cert.write_text("synthetic certificate", encoding="utf-8")
    key.write_text("synthetic private key placeholder", encoding="utf-8")
    frontend.mkdir()
    static.mkdir()
    return {
        "DJANGO_DEBUG": "false",
        "DJANGO_ENABLE_GIS": "true",
        "DJANGO_TRUST_PROXY_SSL_HEADER": "true",
        "DJANGO_ALLOWED_HOSTS": "bims.internal.example,localhost",
        "BIMS_HTTPS_ORIGIN": "https://bims.internal.example",
        "BIMS_LAN_HOST": "bims.internal.example",
        "BIMS_LAN_BIND": "192.168.50.10",
        "BIMS_TLS_CERT": str(cert),
        "BIMS_TLS_KEY": str(key),
        "BIMS_FRONTEND_DIST": str(frontend),
        "BIMS_STATIC_ROOT": str(static),
        "DJANGO_SECRET_KEY": "synthetic-only-key-with-at-least-32-characters",
        "POSTGRES_PASSWORD": "synthetic-only-password",
        "POSTGRES_DB": "synthetic_db",
        "POSTGRES_USER": "synthetic_user",
    }


def test_trusted_private_https_configuration_passes_static_checks(tmp_path):
    assert configuration_errors(valid_values(tmp_path)) == []


def test_development_defaults_and_placeholders_fail_without_leaking_values(tmp_path):
    values = valid_values(tmp_path) | {
        "DJANGO_DEBUG": "true",
        "DJANGO_ENABLE_GIS": "false",
        "DJANGO_TRUST_PROXY_SSL_HEADER": "false",
        "DJANGO_ALLOWED_HOSTS": "*",
        "BIMS_HTTPS_ORIGIN": "http://localhost:8000",
        "DJANGO_SECRET_KEY": "replace-with-secret",
        "POSTGRES_PASSWORD": "replace-locally",
    }
    errors = configuration_errors(values)
    assert len(errors) == 8
    assert all("replace" not in error and "synthetic" not in error for error in errors)


def test_malformed_origin_is_reported_without_crashing(tmp_path):
    values = valid_values(tmp_path)
    values["BIMS_HTTPS_ORIGIN"] = "https://[broken:port"
    values["BIMS_LAN_HOST"] = ""
    assert configuration_errors(values) == [
        "Set one HTTPS origin matching an allowed LAN host",
        "Set ingress host to the HTTPS origin on port 443",
    ]


def test_proxy_header_trust_is_opt_in_and_invalid_values_fail(tmp_path):
    values = valid_values(tmp_path)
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


@pytest.mark.parametrize("bind", ["0.0.0.0", "127.0.0.1", "192.0.2.10", "example.test"])
def test_public_loopback_and_nonaddress_ingress_bind_are_rejected(tmp_path, bind):
    values = valid_values(tmp_path)
    values["BIMS_LAN_BIND"] = bind
    assert "Bind HTTPS ingress to one private LAN interface" in configuration_errors(
        values
    )


def test_missing_ingress_files_and_mismatched_host_fail_without_paths_in_output(
    tmp_path,
):
    values = valid_values(tmp_path)
    values["BIMS_TLS_KEY"] = str(tmp_path / "missing.pem")
    values["BIMS_FRONTEND_DIST"] = str(tmp_path / "missing-dist")
    values["BIMS_LAN_HOST"] = "different.internal.example"
    errors = configuration_errors(values)
    assert len(errors) == 3
    assert all(str(tmp_path) not in error for error in errors)


def test_private_key_and_private_media_cannot_be_under_public_roots(tmp_path):
    values = valid_values(tmp_path)
    key = Path(values["BIMS_FRONTEND_DIST"]) / "wrong-place.pem"
    key.write_text("synthetic key", encoding="utf-8")
    values["BIMS_TLS_KEY"] = str(key)
    values["PRIVATE_MEDIA_ROOT"] = str(Path(values["BIMS_STATIC_ROOT"]) / "private")
    errors = configuration_errors(values)
    assert "Keep BIMS_TLS_KEY outside public asset directories" in errors
    assert "Keep PRIVATE_MEDIA_ROOT outside public asset directories" in errors


def test_relative_private_media_path_is_rejected(tmp_path):
    values = valid_values(tmp_path)
    values["PRIVATE_MEDIA_ROOT"] = "frontend/dist/private"
    assert "Set an absolute PRIVATE_MEDIA_ROOT path" in configuration_errors(values)
