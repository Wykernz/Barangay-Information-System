"""Regression coverage for administrator role separation."""

import pytest
from rest_framework.exceptions import PermissionDenied

from accounts.admin_services import change_account_role
from accounts.capabilities import Role
from accounts.models import AccountAuthorization

pytestmark = pytest.mark.django_db


@pytest.mark.parametrize(
    "requested_role",
    [
        Role.BARANGAY_ADMIN,
        Role.BARANGAY_STAFF,
        Role.HEALTH_WORKER,
    ],
)
@pytest.mark.parametrize("active", [True, False])
def test_system_administrator_cannot_be_demoted(django_user_model, requested_role, active):
    actor = django_user_model.objects.create_user(
        username="synthetic-role-issuer",
        is_active=True,
    )
    AccountAuthorization.objects.create(
        account=actor,
        role=Role.SYSTEM_ADMIN,
    )

    target = django_user_model.objects.create_user(
        username="synthetic-role-target",
        is_active=active,
    )
    state = AccountAuthorization.objects.create(
        account=target,
        role=Role.SYSTEM_ADMIN,
    )

    original_revision = state.revision
    original_password = target.password

    with pytest.raises(PermissionDenied):
        change_account_role(
            actor=actor,
            account_id=target.pk,
            expected_revision=str(AccountAuthorization.objects.get(account_id=target.pk).revision),
            role=requested_role,
        )

    target.refresh_from_db()
    state.refresh_from_db()

    assert state.role == Role.SYSTEM_ADMIN
    assert state.revision == original_revision
    assert target.is_active == active
    assert target.password == original_password
