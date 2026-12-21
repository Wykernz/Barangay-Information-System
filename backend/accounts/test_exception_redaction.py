"""Production Django HTML/text reports must not expose credential stack copies."""

import json
import sys

import pytest
from django.test import RequestFactory
from django.views.debug import ExceptionReporter, SafeExceptionReporterFilter

from accounts.exception_filter import CredentialExceptionReporterFilter
from accounts.test_account_reactivation import endpoint, environment, issuer, payload, post, target

__all__ = ["environment", "issuer", "target"]


def capture_report(request, report_filter):
    request.exception_reporter_filter = report_filter
    try:
        # Unannotated caller copies model framework/serializer locals. Do not
        # include the canary in the exception message or in source literals.
        parsed = (
            json.loads(request.body) if request.content_type == "application/json" else request.POST
        )
        secret_copy = next(iter(parsed.values()))
        assert secret_copy
        raise RuntimeError("Controlled synthetic exception")
    except RuntimeError:
        reporter = ExceptionReporter(request, *sys.exc_info())
        return reporter.get_traceback_text() + reporter.get_traceback_html()


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/auth/login/",
        "/api/v1/auth/password-change/",
        "/api/v1/administration/mfa/verify/",
        "/api/v1/administration/accounts/1/reactivate/",
        "/api/v1/administration/accounts/1/temporary-password/",
        "/api/v1/administration/accounts/",
        "/api/v1/administration/accounts/1/initial-role/",
        "/api/v1/administration/accounts/1/role/",
    ],
)
@pytest.mark.parametrize("field", ["password", "temporary_password", "code", "secret", "reason"])
@pytest.mark.parametrize("content_type", ["application/json", "multipart/form-data"])
def test_credential_copies_redacted(settings, path, field, content_type):
    from secrets import token_urlsafe

    settings.DEBUG = False
    canary = token_urlsafe(32)
    factory = RequestFactory()
    if content_type == "application/json":
        request = factory.post(path, {field: canary}, content_type=content_type)
    else:
        request = factory.post(path, {field: canary})
    # Prove the default filter leaks an unannotated copy even when the request
    # POST annotation is present. No credential values enter pytest assertions.
    request.sensitive_post_parameters = "__ALL__"
    default_leaked = canary in capture_report(request, SafeExceptionReporterFilter())
    protected_leaked = canary in capture_report(request, CredentialExceptionReporterFilter())
    assert default_leaked
    assert not protected_leaked


def test_filter_configuration(settings):
    assert settings.DEFAULT_EXCEPTION_REPORTER_FILTER == (
        "accounts.exception_filter.CredentialExceptionReporterFilter"
    )


def test_unrelated_reports_retain_locals(settings):
    settings.DEBUG = False
    request = RequestFactory().post("/api/v1/readiness/", {"value": "synthetic-context"})
    assert "synthetic-context" in capture_report(request, CredentialExceptionReporterFilter())


@pytest.mark.django_db
def test_real_reactivation_exception_report_and_log_redaction(
    issuer, target, monkeypatch, caplog, settings
):
    from secrets import token_urlsafe

    from accounts import credentials

    settings.DEBUG = False
    generated = token_urlsafe(32)
    monkeypatch.setattr(credentials.secrets, "token_urlsafe", lambda size: generated)
    original = credentials.record_event

    def fail_audit(**kwargs):
        if kwargs["action"] == "accounts.admin.reactivate":
            raise RuntimeError("Controlled synthetic audit failure")
        return original(**kwargs)

    monkeypatch.setattr(credentials, "record_event", fail_audit)
    request_payload = payload(issuer)
    issuer[0].raise_request_exception = False
    response = post(issuer[0], endpoint(target), request_payload)
    assert response.status_code == 500
    reports = []
    for record in caplog.records:
        if record.exc_info and getattr(record, "request", None):
            reporter = ExceptionReporter(record.request, *record.exc_info)
            reports.append(reporter.get_traceback_text() + reporter.get_traceback_html())
    assert reports
    evidence = "".join(reports) + caplog.text
    leaked = any(
        value in evidence
        for value in (generated, request_payload["code"], request_payload["reason"])
    )
    assert not leaked
