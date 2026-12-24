"""Sanitized denial accounting outside the reactivation mutation transaction."""

from secrets import token_urlsafe
from uuid import UUID

import pytest
from django.test import Client

from accounts import admin_api, credentials, reactivation_audit
from accounts.models import AccountAuthorization, AdministratorMFA, CapabilityGrant, User
from accounts.test_account_reactivation import (
    FIXED_TIME,
    endpoint,
    environment,
    issuer,
    login_account,
    payload,
    post,
    snapshot,
    target,
)
from audit.models import AuditEvent

__all__ = ["environment", "issuer", "target"]
pytestmark = pytest.mark.django_db
ACTION = "accounts.admin.reactivate_denied"


def denials():
    return AuditEvent.objects.filter(action=ACTION)


@pytest.fixture
def preserved(issuer, target):
    CapabilityGrant.objects.create(
        authorization=target.authorization_state,
        capability=CapabilityGrant._meta.get_field("capability").choices[0][0],
    )
    return (
        snapshot(target),
        list(target.authorization_state.capability_grants.values()),
        AdministratorMFA.objects.get(authorization=issuer[1]).last_accepted_step,
    )


def assert_preserved(issuer, target, before):
    unchanged = (
        snapshot(target) == before[0]
        and list(target.authorization_state.capability_grants.values()) == before[1]
        and AdministratorMFA.objects.get(authorization=issuer[1]).last_accepted_step == before[2]
    )
    assert unchanged


def invalid_code(issuer):
    accepted = {issuer[2].at(issuer[3][0] + delta) for delta in (-30, 0, 30)}
    return next(f"{value:06d}" for value in range(4) if f"{value:06d}" not in accepted)


@pytest.mark.parametrize("kind", ["invalid", "replayed"])
def test_mfa_denial_is_single_sanitized_and_attributed(issuer, target, preserved, kind):
    code = invalid_code(issuer) if kind == "invalid" else issuer[2].at(FIXED_TIME)
    response = post(issuer[0], endpoint(target), payload(issuer, code=code))
    assert response.status_code == 403
    event = denials().get()
    assert event.metadata == {"category": "mfa_rejected", "target_attribution": "target"}
    assert event.actor_id == issuer[1].account_id
    assert event.target_id == UUID(int=target.pk)
    assert event.target_type == "accounts.user"
    assert event.correlation_id is not None
    assert_preserved(issuer, target, preserved)
    assert not AuditEvent.objects.filter(action="accounts.admin.reactivate").exists()


def test_ineligible_target_is_audited_without_review_text(issuer, target):
    target.is_active = True
    target.save(update_fields=["is_active"])
    before = snapshot(target)
    response = post(issuer[0], endpoint(target), payload(issuer, reason=token_urlsafe(40)))
    assert response.status_code == 403
    assert response.json() == {"detail": "Account is not eligible for reactivation."}
    event = denials().get()
    assert event.metadata == {"category": "target_ineligible", "target_attribution": "target"}
    assert event.target_id == UUID(int=target.pk)
    assert snapshot(target) == before


@pytest.mark.parametrize("kind", ["missing", "staff_flag", "superuser", "unmanaged", "self"])
def test_unavailable_targets_have_identical_external_and_audit_categories(issuer, target, kind):
    account_id = target.pk
    if kind == "missing":
        account_id = User.objects.order_by("-pk").first().pk + 1000
    elif kind == "staff_flag":
        User.objects.filter(pk=target.pk).update(is_staff=True)
    elif kind == "superuser":
        User.objects.filter(pk=target.pk).update(is_superuser=True)
    elif kind == "unmanaged":
        account_id = User.objects.create_user(username="synthetic-unmanaged-denial").pk
    else:
        account_id = issuer[1].account_id
    response = post(
        issuer[0], f"/api/v1/administration/accounts/{account_id}/reactivate/", payload(issuer)
    )
    assert response.status_code == 403
    assert response.json() == {"detail": "Account is not eligible for reactivation."}
    event = denials().get()
    assert event.metadata == {"category": "target_unavailable", "target_attribution": "issuer"}
    assert event.actor_id == issuer[1].account_id
    assert event.target_id == UUID(int=issuer[1].account_id)


def test_denial_survives_rolled_back_intermediate_mutations(issuer, target, preserved, monkeypatch):
    def reject_after_changes(**kwargs):
        User.objects.filter(pk=target.pk).update(is_active=True)
        AccountAuthorization.objects.filter(account=target).update(revision=999)
        target.authorization_state.capability_grants.all().delete()
        AdministratorMFA.objects.filter(authorization=issuer[1]).update(last_accepted_step=999)
        return False

    monkeypatch.setattr(credentials, "verify_administrator_code", reject_after_changes)
    response = post(issuer[0], endpoint(target), payload(issuer))
    assert response.status_code == 403
    assert_preserved(issuer, target, preserved)
    assert denials().get().metadata["category"] == "mfa_rejected"


def test_denial_audit_failure_rolls_back_event_and_reports_safely(
    issuer, target, preserved, monkeypatch, caplog
):
    marker = token_urlsafe(40)
    original = reactivation_audit.record_event
    before = AuditEvent.objects.count()

    def fail_after_insert(**kwargs):
        original(**kwargs)
        raise RuntimeError(marker)

    monkeypatch.setattr(reactivation_audit, "record_event", fail_after_insert)
    response = post(issuer[0], endpoint(target), payload(issuer, code=invalid_code(issuer)))
    assert response.status_code == 503
    assert "no-store" in response["Cache-Control"]
    assert response.json() == {"detail": "Security auditing unavailable."}
    assert AuditEvent.objects.count() == before
    assert_preserved(issuer, target, preserved)
    assert "Account reactivation denial audit unavailable." in caplog.text
    leaked = marker in caplog.text or marker in response.content.decode()
    assert not leaked
    records = [record for record in caplog.records if record.name == "accounts.admin_api"]
    assert records and all(record.exc_info is None for record in records)


@pytest.mark.parametrize(
    "action", ["accounts.admin.reactivate", "accounts.temporary_password_issued"]
)
def test_success_audit_failure_never_becomes_a_business_denial(
    issuer, target, preserved, monkeypatch, action
):
    original = credentials.record_event
    before = AuditEvent.objects.count()

    def fail_after_insert(**kwargs):
        original(**kwargs)
        if kwargs["action"] == action:
            raise RuntimeError("Controlled synthetic success audit failure")

    monkeypatch.setattr(credentials, "record_event", fail_after_insert)
    issuer[0].raise_request_exception = False
    response = post(issuer[0], endpoint(target), payload(issuer))
    assert response.status_code == 500
    assert_preserved(issuer, target, preserved)
    assert AuditEvent.objects.count() == before


def test_success_has_no_denial(issuer, target):
    response = post(issuer[0], endpoint(target), payload(issuer))
    assert response.status_code == 200
    assert not denials().exists()


def test_denial_exception_reports_and_metadata_exclude_request_secrets(
    issuer, target, monkeypatch, settings
):
    import json
    import sys

    from django.test import RequestFactory
    from django.views.debug import ExceptionReporter

    settings.DEBUG = False
    marker = token_urlsafe(40)
    data = payload(issuer, code=invalid_code(issuer), reason=marker)
    request = RequestFactory().post(endpoint(target), data, content_type="application/json")
    original = admin_api.record_reactivation_denial
    clean_reports = []

    def inspect_denial(**kwargs):
        reporter = ExceptionReporter(request, *sys.exc_info())
        evidence = reporter.get_traceback_text() + reporter.get_traceback_html()
        clean_reports.append(all(value not in evidence for value in (marker, data["code"])))
        return original(**kwargs)

    monkeypatch.setattr(admin_api, "record_reactivation_denial", inspect_denial)
    response = post(issuer[0], endpoint(target), data)
    assert response.status_code == 403
    assert clean_reports == [True]
    event = denials().get()
    clean_metadata = all(
        value not in json.dumps(event.metadata) for value in (marker, data["code"])
    )
    assert clean_metadata


@pytest.mark.parametrize(
    "kind",
    [
        "malformed",
        "invalid_reason",
        "invalid_identifier",
        "anonymous",
        "unverified",
        "unauthorized",
        "csrf",
        "rate_account",
        "rate_ip",
        "limiter_failure",
        "mfa_failure",
        "stale",
    ],
)
def test_excluded_requests_do_not_emit_denials(issuer, target, preserved, monkeypatch, kind):
    from common.rate_limits import Budget, LimiterUnavailable, consume

    client = issuer[0]
    data = payload(issuer)
    path = endpoint(target)
    expected = 403
    if kind in {"malformed", "invalid_reason", "invalid_identifier"}:
        expected = 400
        if kind == "malformed":
            data["extra"] = token_urlsafe(40)
        elif kind == "invalid_reason":
            data["reason"] = token_urlsafe(40) + "\ninvalid"
        else:
            path = "/api/v1/administration/accounts/not-an-id/reactivate/"
    elif kind == "anonymous":
        client = Client(enforce_csrf_checks=True)
        client.get("/api/v1/auth/csrf/")
    elif kind == "unverified":
        client = login_account(issuer[1].account)
    elif kind == "unauthorized":
        from accounts.test_account_reactivation import PASSWORD

        user = User.objects.create_user(username="synthetic-denial-nonadmin", password=PASSWORD)
        AccountAuthorization.objects.create(account=user, role="barangay_staff")
        client = login_account(user)
    elif kind.startswith("rate_"):
        from django.conf import settings

        name = "mfa_account" if kind == "rate_account" else "mfa_ip"
        value = str(issuer[1].account_id) if kind == "rate_account" else "127.0.0.1"
        for _ in range(settings.RATE_LIMITS["LIMITS"][name]):
            consume([Budget(name, value)])
        expected = 429
    elif kind == "limiter_failure":

        def unavailable(*args, **kwargs):
            raise LimiterUnavailable("Controlled synthetic outage")

        monkeypatch.setattr(admin_api, "consume", unavailable)
        expected = 503
    elif kind == "mfa_failure":
        from accounts.mfa import MFAUnavailable

        def unavailable(**kwargs):
            raise MFAUnavailable("Controlled synthetic outage")

        monkeypatch.setattr(credentials, "verify_administrator_code", unavailable)
        expected = 503
    elif kind == "stale":
        AccountAuthorization.objects.filter(pk=issuer[1].pk).update(revision=issuer[1].revision + 1)
        expected = 401
    response = post(client, path, data, csrf=kind != "csrf")
    assert response.status_code == expected
    assert not denials().exists()
    if kind != "stale":
        assert_preserved(issuer, target, preserved)
