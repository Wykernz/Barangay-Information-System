"""Synthetic onboarding admission and independent legacy boundary regressions."""

from unittest.mock import patch

import pytest
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from rest_framework.exceptions import PermissionDenied

from accounts.admin_services import deactivate_account
from accounts.capabilities import Role
from accounts.lifecycle import authenticated_access_allowed, require_ordinary_recovery_eligibility
from accounts.models import AccountAuthorization, User
from accounts.principal_loader import load_principal
from accounts.roles import assign_staff_role
from accounts.staff_identities import create_staff_identity
from audit.models import AuditEvent

pytestmark = pytest.mark.django_db


@pytest.mark.parametrize("privilege", ["none", "grant", "group", "permission", "mfa"])
def test_null_role_rejects_usable_password_and_forged_bound_session(administrator, privilege):
    from django.contrib.auth.models import Group, Permission
    from django.test import Client, RequestFactory

    from accounts.models import AdministratorMFA, CapabilityGrant
    from accounts.session_security import (
        SESSION_REVISION_KEY,
        authorization_session_is_valid,
        bind_authorization_session,
    )

    user = create(administrator, username=f"synthetic-fault-{privilege}")
    state = user.authorization_state
    user.is_active = True
    user.set_password("Synthetic-Fault-Password-2026!")
    user.save()
    if privilege == "grant":
        CapabilityGrant.objects.create(authorization=state, capability="resident.view")
    elif privilege == "group":
        user.groups.add(Group.objects.create(name="Healthcare Administrators"))
    elif privilege == "permission":
        user.user_permissions.add(Permission.objects.first())
    elif privilege == "mfa":
        AdministratorMFA.objects.create(authorization=state, encrypted_secret=b"synthetic-opaque")
    request = RequestFactory().get("/api/v1/session/")
    request.user = user
    request.session = {SESSION_REVISION_KEY: state.revision}
    assert not bind_authorization_session(request)
    assert not authorization_session_is_valid(request)
    client = Client()
    response = client.post(
        "/api/v1/auth/login/",
        {"username": user.username, "password": "Synthetic-Fault-Password-2026!"},
        content_type="application/json",
    )
    assert response.status_code == 401
    client.force_login(user)
    session = client.session
    session[SESSION_REVISION_KEY] = state.revision
    session.save()
    for path in (
        "/api/v1/session/",
        "/api/v1/residents/",
        "/api/v1/health/workspace/",
        "/api/v1/gis/config/",
    ):
        assert client.get(path).status_code in {401, 403}


@pytest.fixture
def administrator():
    user = User.objects.create_user(username="synthetic-onboarding-admin")
    AccountAuthorization.objects.create(account=user, role=Role.SYSTEM_ADMIN)
    return user


def create(administrator, **kwargs):
    return create_staff_identity(
        actor=administrator,
        username=kwargs.get("username", "synthetic-new-identity"),
        display_name=kwargs.get("display_name", "Synthetic Identity"),
    )


def test_creation_restricts_identity_and_records_verified_audit(administrator):
    user = create(administrator)
    state = user.authorization_state
    assert state.role is None and state.provisioning_origin == "staff_identity"
    assert state.revision == 1 and not state.initial_activation_pending
    assert not user.is_active and not user.has_usable_password()
    assert not user.is_staff and not user.is_superuser and not user.password_change_required
    assert user.password_changed_at is None and user.temporary_password_issued_at is None
    assert not user.groups.exists() and not user.user_permissions.exists()
    assert not state.capability_grants.exists()
    event = AuditEvent.objects.get(action="accounts.admin.identity_created")
    assert event.actor_id == administrator.pk
    assert event.metadata == {"state": "unassigned", "revision": 1}


@pytest.mark.parametrize("field", ["username", "display_name"])
@pytest.mark.parametrize(
    "value", [None, True, 12, [], {}, "", "  ", "a" * 151, "bad\n", "\x00bad", "\ud800"]
)
def test_identity_rejects_invalid_fields_atomically(administrator, field, value):
    before = User.objects.count()
    with pytest.raises(ValidationError):
        create(administrator, **{field: value})
    assert User.objects.count() == before
    assert not AuditEvent.objects.filter(action="accounts.admin.identity_created").exists()


def test_normalized_case_variant_duplicate_is_rejected(administrator):
    user = create(administrator, username="  Ｓynthetic.Mixed  ")
    assert user.username == "Synthetic.Mixed"
    with pytest.raises(ValidationError):
        create(administrator, username="synthetic.mixed")


def test_success_audit_failure_rolls_back_identity(administrator):
    with patch("accounts.staff_identities.record_event", side_effect=RuntimeError("synthetic")):
        with pytest.raises(RuntimeError):
            create(administrator)
    assert not User.objects.filter(username="synthetic-new-identity").exists()


def test_fault_injected_active_usable_password_still_denied(administrator):
    user = create(administrator)
    user.is_active = True
    user.set_password("Synthetic-Fault-Injection-2026!")
    user.save()
    state = user.authorization_state
    assert load_principal(user) is None
    assert not authenticated_access_allowed(user, state)
    with pytest.raises(PermissionDenied):
        require_ordinary_recovery_eligibility(user, state)


def test_deactivation_and_legacy_assignment_cannot_strand_unassigned(administrator):
    user = create(administrator)
    for operation in (
        lambda: deactivate_account(actor=administrator, account_id=user.pk),
        lambda: assign_staff_role(user=user, role="barangay_admin"),
    ):
        with pytest.raises((PermissionDenied, ValidationError)):
            operation()
    user.refresh_from_db()
    assert user.authorization_state.inactive_reason is None
    assert user.authorization_state.revision == 1
    assert not user.groups.exists()


@pytest.mark.parametrize(
    "changes",
    [
        {"provisioning_origin": "existing"},
        {"provisioning_origin": "invented"},
        {"role": Role.SYSTEM_ADMIN},
        {"initial_activation_pending": True},
    ],
)
def test_database_rejects_invalid_origin_role_combinations(administrator, changes):
    user = create(administrator)
    with pytest.raises(IntegrityError), transaction.atomic():
        AccountAuthorization.objects.filter(account=user).update(**changes)


def test_legacy_identity_is_not_backfilled(administrator):
    legacy = User.objects.create_user(username="synthetic-unmanaged")
    create(administrator)
    assert not AccountAuthorization.objects.filter(account=legacy).exists()


def test_directory_eligibility_serialization_has_bounded_queries(
    administrator, django_assert_num_queries
):
    from accounts.admin_api import AccountDirectorySerializer, AdministratorAccountViewSet

    for index in range(30):
        create(administrator, username=f"synthetic-directory-{index:02}")
    query = AdministratorAccountViewSet().get_queryset().filter(lifecycle_status="unassigned")
    assert query.count() == 30
    with django_assert_num_queries(1):
        data = AccountDirectorySerializer(query[:25], many=True).data
        assert len(data) == 25 and all(item["initial_role_assignment_eligible"] for item in data)
