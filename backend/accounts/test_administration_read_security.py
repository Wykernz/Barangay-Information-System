"""Security event, audit and role policy API acceptance."""

import pytest
from django.test import Client

from accounts.capabilities import (
    Capability,
    Decision,
    Role,
    policy_decision,
)
from accounts.test_account_reactivation import (
    environment,
    issuer,
    login_account,
)
from audit.models import AuditEvent
from audit.services import record_event

__all__ = ["environment", "issuer"]

pytestmark = pytest.mark.django_db

BASE = "/api/v1/administration/accounts/"
SECURITY = BASE + "security-events/"
AUDIT = BASE + "administrative-audit/"
POLICY = BASE + "role-policies/"

SECRET = "Synthetic-Private-Audit-Metadata"

FIELDS = {
    "id",
    "occurred_at",
    "action",
    "label",
    "category",
    "outcome",
    "actor_username",
}


def seed(state, action, actor=True):
    record_event(
        action=action,
        actor=state.account if actor else None,
        target=state.account,
        metadata={"private_reference": SECRET},
    )


@pytest.mark.parametrize("endpoint", [SECURITY, AUDIT, POLICY])
def test_anonymous_access_denied(endpoint):
    response = Client().get(endpoint)
    assert response.status_code in (401, 403)


@pytest.mark.parametrize("endpoint", [SECURITY, AUDIT, POLICY])
def test_unverified_administrator_denied(issuer, endpoint):
    state = issuer[1]
    client = login_account(state.account)

    response = client.get(endpoint)

    assert response.status_code in (401, 403)


@pytest.mark.parametrize("endpoint", [SECURITY, AUDIT, POLICY])
def test_verified_administrator_private_response(issuer, endpoint):
    response = issuer[0].get(endpoint)

    assert response.status_code == 200
    assert "no-store" in response["Cache-Control"]
    assert "private" in response["Cache-Control"]


@pytest.mark.parametrize("endpoint", [SECURITY, AUDIT])
def test_raw_audit_metadata_not_disclosed(issuer, endpoint):
    client, state, _, _ = issuer

    seed(state, "accounts.admin.mfa_recovery_completed", actor=False)

    response = client.get(endpoint)

    assert response.status_code == 200
    assert SECRET not in response.content.decode()

    rows = response.json()["results"]

    assert rows
    assert all(set(row) == FIELDS for row in rows)

    completed = next(
        row for row in rows
        if row["action"] == "accounts.admin.mfa_recovery_completed"
    )

    assert completed["actor_username"] is None
    assert completed["category"] == "authenticator"
    assert completed["outcome"] == "success"


def test_security_subset_and_administrative_audit(issuer):
    client, state, _, _ = issuer

    seed(state, "accounts.admin.identity_created")
    seed(state, "accounts.admin.mfa_recovery_authorized")
    seed(state, "synthetic.unclassified.action")

    security = client.get(SECURITY).json()["results"]
    audit = client.get(AUDIT).json()["results"]

    security_actions = {row["action"] for row in security}
    audit_actions = {row["action"] for row in audit}

    assert "accounts.admin.identity_created" not in security_actions
    assert "accounts.admin.identity_created" in audit_actions

    assert "accounts.admin.mfa_recovery_authorized" in security_actions
    assert "accounts.admin.mfa_recovery_authorized" in audit_actions

    assert "synthetic.unclassified.action" not in security_actions
    assert "synthetic.unclassified.action" not in audit_actions


@pytest.mark.parametrize("endpoint", [SECURITY, AUDIT])
@pytest.mark.parametrize(
    "query",
    [
        "page=0",
        "page=-1",
        "page=10001",
        "page=abc",
        "page=1&page=2",
        "category=unknown",
        "outcome=unknown",
        "unsupported=true",
        "search=" + "x" * 151,
    ],
)
def test_invalid_event_filters_rejected(issuer, endpoint, query):
    response = issuer[0].get(f"{endpoint}?{query}")

    assert response.status_code == 400
    assert "no-store" in response["Cache-Control"]


@pytest.mark.parametrize("endpoint", [SECURITY, AUDIT])
def test_category_and_outcome_filters(issuer, endpoint):
    client, state, _, _ = issuer

    seed(state, "accounts.admin.mfa_recovery_denied")
    seed(state, "accounts.admin.mfa_recovery_completed")
    seed(state, "accounts.admin.capability_change_denied")

    response = client.get(
        endpoint,
        {"category": "authenticator", "outcome": "denied"},
    )

    assert response.status_code == 200

    rows = response.json()["results"]

    assert rows
    assert all(
        row["category"] == "authenticator"
        and row["outcome"] == "denied"
        for row in rows
    )


@pytest.mark.parametrize("endpoint", [SECURITY, AUDIT])
def test_search_uses_safe_projected_fields(issuer, endpoint):
    client, state, _, _ = issuer

    seed(state, "accounts.admin.mfa_recovery_completed")

    response = client.get(
        endpoint,
        {"search": "Replacement authenticator confirmed"},
    )

    assert response.status_code == 200
    assert response.json()["results"]

    response = client.get(endpoint, {"search": SECRET})

    assert response.status_code == 200
    assert response.json()["results"] == []


@pytest.mark.parametrize("endpoint", [SECURITY, AUDIT])
def test_pagination_has_no_duplicate_events(issuer, endpoint):
    client, state, _, _ = issuer

    for _ in range(30):
        seed(state, "accounts.admin.mfa_recovery_completed")

    filters = {
        "search": "Replacement authenticator confirmed",
    }

    first = client.get(
        endpoint, {**filters, "page": 1}
    ).json()

    second = client.get(
        endpoint, {**filters, "page": 2}
    ).json()

    assert first["page_size"] == 25
    assert len(first["results"]) == 25
    assert first["has_next"] is True
    assert first["has_previous"] is False

    assert len(second["results"]) == 5
    assert second["has_previous"] is True
    assert second["has_next"] is False

    first_ids = {row["id"] for row in first["results"]}
    second_ids = {row["id"] for row in second["results"]}

    assert not first_ids & second_ids


@pytest.mark.parametrize("endpoint", [SECURITY, AUDIT, POLICY])
def test_read_endpoints_reject_mutation(issuer, endpoint):
    client = issuer[0]
    before = AuditEvent.objects.count()

    response = client.post(
        endpoint,
        data={},
        content_type="application/json",
        HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value,
    )

    assert response.status_code == 405
    assert AuditEvent.objects.count() == before


def test_role_policy_complete_and_unique(issuer):
    response = issuer[0].get(POLICY)

    assert response.status_code == 200

    roles = response.json()["roles"]

    assert len(roles) == len(Role)
    assert {row["role"] for row in roles} == {
        role.value for role in Role
    }

    for row in roles:
        capabilities = row["capabilities"]

        assert len(capabilities) == len(Capability)

        assert {
            item["capability"] for item in capabilities
        } == {
            capability.value for capability in Capability
        }

        for item in capabilities:
            assert item["decision"] == policy_decision(
                row["role"], item["capability"]
            ).value


@pytest.mark.parametrize(
    "role",
    [
        Role.BARANGAY_ADMIN,
        Role.BARANGAY_STAFF,
        Role.HEALTH_WORKER,
    ],
)
@pytest.mark.parametrize(
    "capability",
    [
        Capability.SECURITY_MANAGE,
        Capability.SECURITY_EVENTS_VIEW,
        Capability.ADMINISTRATIVE_AUDIT_VIEW,
        Capability.ACCOUNT_ASSIGN_ROLE,
        Capability.SESSION_REVOKE,
    ],
)
def test_operational_roles_cannot_inherit_admin_access(
    role, capability
):
    assert policy_decision(role, capability) == Decision.DENIED


def test_role_policy_critical_boundaries():
    assert policy_decision(
        Role.SYSTEM_ADMIN, Capability.RESIDENT_VIEW
    ) == Decision.DENIED

    assert policy_decision(
        Role.BARANGAY_STAFF, Capability.RESIDENT_VIEW
    ) == Decision.RESTRICTED

    assert policy_decision(
        Role.HEALTH_WORKER, Capability.HEALTH_LOOKUP
    ) == Decision.ALLOWED

    for role in Role:
        assert policy_decision(
            role, Capability.AUDIT_MODIFY
        ) == Decision.DENIED

        assert policy_decision(
            role, Capability.REGISTRY_DELETE
        ) == Decision.DENIED

    assert policy_decision(
        "unknown-role", Capability.SECURITY_MANAGE
    ) == Decision.DENIED

    assert policy_decision(
        Role.SYSTEM_ADMIN, "unknown-capability"
    ) == Decision.DENIED
