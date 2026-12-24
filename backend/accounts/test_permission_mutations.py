"""Isolated permission mutation security regression tests."""

import pytest

from accounts import grant_services
from accounts.capabilities import Capability
from accounts.models import (
    AccountAuthorization,
    AdministratorMFA,
    CapabilityGrant,
    User,
)
from accounts.test_account_reactivation import (
    PASSWORD,
    environment,
    issuer,
    login_account,
    payload,
    post,
)
from audit.models import AuditEvent
from profiling.models import FormDefinition, Resident

__all__ = ["environment", "issuer"]
pytestmark = pytest.mark.django_db

DENIAL = "accounts.admin.capability_change_denied"


@pytest.fixture
def subject(issuer):
    from django.utils import timezone

    from accounts.capabilities import Decision, policy_decision
    from accounts.grant_policy import require_grant_target_eligibility
    from accounts.lifecycle import OPERATIONAL_ROLES

    eligible_roles = sorted(
        (
            role for role in OPERATIONAL_ROLES
            if policy_decision(
                role, Capability.RESIDENT_VIEW
            ) == Decision.RESTRICTED
        ),
        key=lambda role: role.value,
    )

    assert eligible_roles, "No eligible restricted role"

    user = User.objects.create_user(
        username="synthetic-permission-subject",
        password=PASSWORD,
        is_active=True,
        is_staff=False,
        is_superuser=False,
        password_change_required=False,
        password_changed_at=timezone.now(),
        temporary_password_issued_at=None,
        temporary_password_expires_at=None,
    )

    state = AccountAuthorization.objects.create(
        account=user,
        role=eligible_roles[0],
    )

    require_grant_target_eligibility(
        actor_id=issuer[1].account_id,
        user=user,
        state=state,
    )

    return user, state


@pytest.fixture
def resident(subject):
    user, _ = subject
    form = FormDefinition.objects.create(
        module=FormDefinition.Module.RESIDENTS,
        name="Synthetic permission test form",
        status=FormDefinition.Status.ACTIVE,
        created_by=user,
    )
    return Resident.objects.create(
        form_definition=form,
        given_name="Synthetic",
        family_name="Permission",
        created_by=user,
    )


def endpoint(subject, operation="grant"):
    return (
        f"/api/v1/administration/accounts/"
        f"{subject[0].pk}/permissions/{operation}/"
    )


def request_data(issuer, subject, resident, **overrides):
    subject[1].refresh_from_db()
    return payload(
        issuer,
        capability=Capability.RESIDENT_VIEW.value,
        resource="resident",
        record_id=str(resident.pk),
        expected_revision=str(subject[1].revision),
        **overrides,
    )


def snapshot(subject, issuer):
    state = subject[1]
    state.refresh_from_db()
    return (
        state.revision,
        list(state.capability_grants.order_by("pk").values()),
        AdministratorMFA.objects.get(
            authorization=issuer[1]
        ).last_accepted_step,
    )


def stored_grant(subject, resident):
    return CapabilityGrant.objects.create(
        authorization=subject[1],
        capability=Capability.RESIDENT_VIEW,
        resource="resident",
        record_id=resident.pk,
    )


def test_grant_success(issuer, subject, resident):
    state = subject[1]
    previous = state.revision
    data = request_data(issuer, subject, resident)

    response = post(
        issuer[0], endpoint(subject), data
    )

    assert response.status_code == 200, response.json()
    assert "no-store" in response["Cache-Control"]

    state.refresh_from_db()
    assert state.revision == previous + 1

    assert state.capability_grants.filter(
        capability=Capability.RESIDENT_VIEW,
        resource="resident",
        record_id=resident.pk,
    ).count() == 1

    result = response.json()
    assert result["operation"] == "grant"
    assert result["authorization_revision"] == str(state.revision)

    event = AuditEvent.objects.get(
        action="accounts.admin.capability_granted"
    )
    assert event.metadata["revision"] == state.revision
    assert not AuditEvent.objects.filter(action=DENIAL).exists()


def test_revoke_success(issuer, subject, resident):
    grant = stored_grant(subject, resident)
    previous = subject[1].revision

    response = post(
        issuer[0],
        endpoint(subject, "revoke"),
        request_data(issuer, subject, resident),
    )

    assert response.status_code == 200, response.json()
    assert not CapabilityGrant.objects.filter(pk=grant.pk).exists()

    subject[1].refresh_from_db()
    assert subject[1].revision == previous + 1

    assert AuditEvent.objects.filter(
        action="accounts.admin.capability_revoked"
    ).count() == 1


def test_grant_invalidates_previous_session(
    issuer, subject, resident
):
    previous_client = login_account(subject[0])

    assert previous_client.get(
        "/api/v1/session/"
    ).status_code == 200

    response = post(
        issuer[0],
        endpoint(subject),
        request_data(issuer, subject, resident),
    )
    assert response.status_code == 200

    response = previous_client.get("/api/v1/session/")
    assert response.status_code == 401
    assert "no-store" in response["Cache-Control"]


@pytest.mark.parametrize(
    "condition,status,category",
    [
        ("stale", 409, "stale_revision"),
        ("duplicate", 409, "already_assigned"),
        ("missing_grant", 409, "not_assigned"),
        ("archived", 403, "record_unavailable"),
        ("unsupported", 403, "unsupported_permission"),
        ("inactive", 403, "target_ineligible"),
        ("invalid_mfa", 403, "mfa_rejected"),
    ],
)
def test_denial_preserves_permission_state(
    issuer, subject, resident, condition, status, category
):
    data = request_data(issuer, subject, resident)
    operation = "grant"

    if condition == "stale":
        data["expected_revision"] = str(
            subject[1].revision + 1
        )
    elif condition == "duplicate":
        stored_grant(subject, resident)
    elif condition == "missing_grant":
        operation = "revoke"
    elif condition == "archived":
        Resident.objects.filter(pk=resident.pk).update(
            is_archived=True
        )
    elif condition == "unsupported":
        data["capability"] = "unsupported.permission"
    elif condition == "inactive":
        User.objects.filter(pk=subject[0].pk).update(
            is_active=False
        )
    elif condition == "invalid_mfa":
        totp, clock = issuer[2], issuer[3]
        valid = {
            totp.at(clock[0] + offset)
            for offset in (-60, -30, 0, 30, 60)
        }
        data["code"] = next(
            f"{value:06d}"
            for value in range(100)
            if f"{value:06d}" not in valid
        )

    before = snapshot(subject, issuer)

    response = post(
        issuer[0], endpoint(subject, operation), data
    )

    assert response.status_code == status, response.json()
    assert snapshot(subject, issuer) == before

    event = AuditEvent.objects.get(action=DENIAL)
    assert event.metadata["category"] == category
    assert event.metadata["operation"] == operation
    assert event.metadata["outcome"] == "denied"


def test_grant_requires_csrf(issuer, subject, resident):
    before = snapshot(subject, issuer)

    response = post(
        issuer[0],
        endpoint(subject),
        request_data(issuer, subject, resident),
        csrf=False,
    )

    assert response.status_code == 403
    assert snapshot(subject, issuer) == before


def test_grant_requires_verified_admin(
    issuer, subject, resident
):
    client = login_account(issuer[1].account)
    before = snapshot(subject, issuer)

    response = post(
        client,
        endpoint(subject),
        request_data(issuer, subject, resident),
    )

    assert response.status_code == 403
    assert snapshot(subject, issuer) == before


def test_grant_audit_failure_rolls_back(
    issuer, subject, resident, monkeypatch
):
    before = snapshot(subject, issuer)
    audit_count = AuditEvent.objects.count()
    original = grant_services.record_event

    def fail_after_insert(**kwargs):
        original(**kwargs)
        raise RuntimeError("Synthetic audit failure")

    monkeypatch.setattr(
        grant_services, "record_event", fail_after_insert
    )

    issuer[0].raise_request_exception = False

    response = post(
        issuer[0],
        endpoint(subject),
        request_data(issuer, subject, resident),
    )

    assert response.status_code == 500
    assert snapshot(subject, issuer) == before
    assert AuditEvent.objects.count() == audit_count
