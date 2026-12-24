"""First assignment, stale targets, audit rollback and credential protocol."""

from unittest.mock import patch

import pytest
from django.core.exceptions import ValidationError
from rest_framework.exceptions import PermissionDenied

from accounts.activation import issue_activation
from accounts.capabilities import Role
from accounts.initial_role_audit import InitialRoleDenied
from accounts.models import AccountAuthorization, User
from accounts.staff_identities import assign_initial_staff_role, create_staff_identity
from accounts.test_credentials import environment, issuer  # noqa: F401
from accounts.test_mfa_http import post
from accounts.test_staff_identities import administrator  # noqa: F401
from audit.models import AuditEvent

__all__ = ["administrator", "environment", "issuer"]

pytestmark = pytest.mark.django_db


def test_staff_contract_schema_is_strict_nullable_and_read_only():
    from drf_spectacular.generators import SchemaGenerator

    schema = SchemaGenerator().get_schema(request=None, public=True)
    directory = schema["components"]["schemas"]["AccountDirectory"]["properties"]
    for field in (
        "authorization_revision",
        "provisioning_origin",
        "lifecycle_status",
        "initial_role_assignment_eligible",
        "initial_credential_eligible",
    ):
        assert directory[field]["readOnly"] is True
    assert directory["role"]["nullable"] is True
    path = "/api/v1/administration/accounts/"
    created = schema["paths"][path]["post"]
    assert (
        created["requestBody"]["content"]["application/json"]["schema"]["additionalProperties"]
        is False
    )
    assert created["responses"]["201"]["content"]["application/json"]["examples"]
    first = schema["paths"][path + "{id}/initial-role/"]["post"]
    assert {"200", "400", "401", "403", "409", "503"} <= set(first["responses"])


def test_directory_combined_filters_counts_pagination_and_legacy_visibility(issuer):
    client, _ = issuer
    for index in range(30):
        user = User.objects.create_user(
            username=f"synthetic-page-{index:02}",
            first_name="Synthetic Directory Label",
            is_active=False,
        )
        AccountAuthorization.objects.create(
            account=user, provisioning_origin="staff_identity", role=None
        )
    legacy = User.objects.create_user(username="synthetic-legacy-visible")
    path = "/api/v1/administration/accounts/"
    filters = {"search": "directory label", "status": "unassigned", "role": "unassigned"}
    first = client.get(path, filters)
    second = client.get(path, {**filters, "page": 2})
    assert first.status_code == second.status_code == 200
    a, b = first.json(), second.json()
    assert a["count"] == b["count"] == 30
    assert len(a["results"]) == 25 and len(b["results"]) == 5
    rows = a["results"] + b["results"]
    assert len({row["id"] for row in rows}) == 30
    assert [row["username"] for row in rows] == sorted(row["username"] for row in rows)
    assert all(
        row["lifecycle_status"] == "unassigned" and row["initial_role_assignment_eligible"]
        for row in rows
    )
    visible = client.get(path, {"search": legacy.username}).json()["results"]
    assert len(visible) == 1 and visible[0]["managed"] is False
    assert visible[0]["authorization_revision"] is None
    assert visible[0]["lifecycle_status"] == "legacy"
    assert client.get(path, {"status": "system_administrator"}).json()["count"] >= 1
    for invalid in ({"role": "invented"}, {"status": "invented"}, {"search": "a" * 151}):
        assert client.get(path, invalid).status_code == 400


def test_new_origin_cannot_complete_even_a_valid_initial_activation_token(administrator, identity):
    from accounts.activation import activation_tokens, complete_activation

    assign(administrator, identity)
    identity.refresh_from_db()
    token = activation_tokens.make_token(identity)
    with pytest.raises(ValidationError):
        complete_activation(
            account_id=identity.pk, token=token, password="Synthetic-Initial-Token-Denied-2026!"
        )
    identity.refresh_from_db()
    assert not identity.is_active and not identity.has_usable_password()
    assert identity.authorization_state.initial_activation_pending


@pytest.fixture
def identity(administrator):
    return create_staff_identity(
        actor=administrator, username="synthetic-first-assignment", display_name="Synthetic First"
    )


def assign(administrator, identity, **kwargs):
    return assign_initial_staff_role(
        actor=administrator,
        account_id=identity.pk,
        role=kwargs.get("role", Role.BARANGAY_STAFF),
        expected_revision=kwargs.get("revision", "1"),
    )


@pytest.mark.parametrize("role", [Role.BARANGAY_ADMIN, Role.BARANGAY_STAFF, Role.HEALTH_WORKER])
def test_first_assignment_has_no_credential_or_privilege_side_effect(administrator, identity, role):
    password = identity.password
    assign(administrator, identity, role=role)
    identity.refresh_from_db()
    state = identity.authorization_state
    assert state.role == role and state.revision == 2 and state.initial_activation_pending
    assert state.provisioning_origin == "staff_identity"
    assert identity.password == password and not identity.is_active
    assert not identity.password_change_required and not state.capability_grants.exists()
    assert AuditEvent.objects.filter(action="accounts.admin.initial_role_assigned").count() == 1
    with pytest.raises(PermissionDenied):
        issue_activation(actor=administrator, account_id=identity.pk)


@pytest.mark.parametrize(
    "revision",
    [None, 1, True, "0", "01", "+1", " 1", "1.0", "1e0", "-1", "9223372036854775808", "９"],
)
def test_revision_representations_rejected_without_mutation(administrator, identity, revision):
    with pytest.raises(ValidationError):
        assign(administrator, identity, revision=revision)
    identity.refresh_from_db()
    assert identity.authorization_state.revision == 1


@pytest.mark.parametrize("role", [None, "", "system_admin", "unassigned", "unknown", 12, True])
def test_role_injection_denied(administrator, identity, role):
    with pytest.raises(ValidationError):
        assign(administrator, identity, role=role)
    assert not AuditEvent.objects.filter(action="accounts.admin.initial_role_assigned").exists()


def test_stale_and_consumed_assignments_conflict_without_extra_success(administrator, identity):
    with pytest.raises(InitialRoleDenied) as stale:
        assign(administrator, identity, revision="2")
    assert stale.value.status_code == 409
    assign(administrator, identity)
    for revision in ("1", "2"):
        with pytest.raises(InitialRoleDenied) as consumed:
            assign(administrator, identity, revision=revision)
        assert consumed.value.status_code == 409
    assert AuditEvent.objects.filter(action="accounts.admin.initial_role_assigned").count() == 1


def test_audit_failure_rolls_back_assignment(administrator, identity):
    with patch("accounts.staff_identities.record_event", side_effect=RuntimeError("synthetic")):
        with pytest.raises(RuntimeError):
            assign(administrator, identity)
    identity.refresh_from_db()
    assert identity.authorization_state.role is None
    assert identity.authorization_state.revision == 1


@pytest.mark.parametrize(
    "kind", ["self", "legacy", "missing", "existing", "classified", "usable", "active"]
)
def test_ineligible_targets_are_never_assigned(administrator, identity, kind):
    if kind == "self":
        identity = administrator
    elif kind == "legacy":
        identity = User.objects.create_user(username="synthetic-legacy-target")
    elif kind == "missing":
        identity.pk = 9223372036854775807
    elif kind == "existing":
        AccountAuthorization.objects.filter(account=identity).update(
            role=Role.BARANGAY_STAFF, provisioning_origin="existing"
        )
    elif kind == "classified":
        AccountAuthorization.objects.filter(account=identity).update(
            inactive_reason="review_required"
        )
    elif kind == "usable":
        identity.set_password("Synthetic-Fault-2026!")
        identity.save()
    elif kind == "active":
        identity.is_active = True
        identity.save()
    with pytest.raises(InitialRoleDenied):
        assign(administrator, identity)
    assert not AuditEvent.objects.filter(action="accounts.admin.initial_role_assigned").exists()


def test_real_http_distinct_contract_and_durable_denial(issuer):
    from uuid import UUID

    client, actor = issuer
    created = post(
        client,
        "/api/v1/administration/accounts/",
        {"username": "synthetic-http-identity", "display_name": "Synthetic HTTP"},
    )
    assert created.status_code == 201 and "no-store" in created["Cache-Control"]
    result = created.json()
    assert result["role"] is None and result["managed"] is True
    assert result["authorization_revision"] == "1"
    assert result["initial_role_assignment_eligible"] is True
    assert result["temporary_password_eligible"] is False
    path = f"/api/v1/administration/accounts/{result['id']}/"
    assert post(client, path + "temporary-password/", {}).status_code == 403
    assert post(client, path + "deactivate/", {}).status_code == 403
    assert (
        post(
            client, path + "initial-role/", {"role": "barangay_staff", "expected_revision": "2"}
        ).status_code
        == 409
    )
    event = AuditEvent.objects.get(action="accounts.admin.initial_role_assignment_denied")
    assert event.target_id == UUID(int=result["id"]) and event.actor_id == actor.account_id
    assert event.correlation_id is not None
    assert event.metadata == {"category": "stale_revision", "target_attribution": "target"}
    assigned = post(
        client, path + "initial-role/", {"role": "barangay_staff", "expected_revision": "1"}
    )
    assert assigned.status_code == 200 and assigned.json()["temporary_password_eligible"] is True
    assert post(client, path + "activation/", {}).status_code == 403


@pytest.mark.parametrize(
    "payload",
    [
        {"role": "barangay_staff"},
        {"role": "system_admin", "expected_revision": "1"},
        {"role": "barangay_staff", "expected_revision": 1},
        {"role": "barangay_staff", "expected_revision": "01"},
        {"role": "barangay_staff", "expected_revision": "1", "actor": "injected"},
    ],
)
def test_invalid_http_input_is_not_a_business_denial(issuer, payload):
    client, _ = issuer
    response = post(
        client, "/api/v1/administration/accounts/9223372036854775807/initial-role/", payload
    )
    assert response.status_code == 400
    assert not AuditEvent.objects.filter(
        action="accounts.admin.initial_role_assignment_denied"
    ).exists()


def test_unavailable_target_anchors_denial_to_verified_issuer_and_fails_closed(issuer):
    from uuid import UUID

    client, actor = issuer
    path = "/api/v1/administration/accounts/9223372036854775807/initial-role/"
    payload = {"role": "barangay_staff", "expected_revision": "1"}
    assert post(client, path, payload).status_code == 403
    event = AuditEvent.objects.get(action="accounts.admin.initial_role_assignment_denied")
    assert event.target_id == UUID(int=actor.account_id)
    assert event.metadata == {"category": "target_unavailable", "target_attribution": "issuer"}
    from audit.services import record_event

    def fail_after_audit_insert(**kwargs):
        record_event(**kwargs)
        raise RuntimeError("synthetic-private-canary")

    with patch("accounts.initial_role_audit.record_event", side_effect=fail_after_audit_insert):
        response = post(client, path, payload)
    assert response.status_code == 503
    assert response.json() == {"detail": "Security auditing unavailable."}
    assert b"canary" not in response.content
    assert (
        AuditEvent.objects.filter(action="accounts.admin.initial_role_assignment_denied").count()
        == 1
    )


def test_invalid_csrf_does_not_write_first_role_denial(issuer):
    client, _ = issuer
    response = post(
        client,
        "/api/v1/administration/accounts/1/initial-role/",
        {"role": "barangay_staff", "expected_revision": "1"},
        csrf=False,
    )
    assert response.status_code == 403
    assert not AuditEvent.objects.filter(
        action="accounts.admin.initial_role_assignment_denied"
    ).exists()


def test_expected_denial_rolls_back_intermediate_mutation_before_durable_audit(issuer):
    client, actor = issuer
    user = create_staff_identity(
        actor=actor.account, username="synthetic-denial-rollback", display_name="Synthetic Rollback"
    )
    original = user.password

    def deny_after_mutation(**kwargs):
        User.objects.filter(pk=user.pk).update(is_active=True)
        AccountAuthorization.objects.filter(account=user).update(revision=9)
        raise InitialRoleDenied("target_ineligible", target=user)

    with patch("accounts.admin_api.assign_initial_staff_role", side_effect=deny_after_mutation):
        response = post(
            client,
            f"/api/v1/administration/accounts/{user.pk}/initial-role/",
            {"role": "barangay_staff", "expected_revision": "1"},
        )
    assert response.status_code == 403
    user.refresh_from_db()
    assert not user.is_active and user.password == original
    assert user.authorization_state.role is None and user.authorization_state.revision == 1
    assert (
        AuditEvent.objects.filter(
            action="accounts.admin.initial_role_assignment_denied", actor=actor.account
        ).count()
        == 1
    )
