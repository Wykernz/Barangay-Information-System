"""Regression coverage for account directory lifecycle indicators."""

import pytest
from django.utils import timezone

from accounts.admin_api import AccountDirectorySerializer, AdministratorAccountViewSet
from accounts.models import AccountAuthorization, User


def directory_data(user):
    # Exercise the same bounded SQL projection used by the real directory.
    current = AdministratorAccountViewSet().get_queryset().get(pk=user.pk)
    return AccountDirectorySerializer(current).data


@pytest.mark.django_db
@pytest.mark.parametrize(
    "role,active,pending,reason,has_timestamp,expected",
    [
        ("barangay_staff", False, False, "deactivated", True, True),
        ("barangay_admin", False, False, "deactivated", True, True),
        ("health_worker", False, False, "deactivated", True, True),
        ("barangay_staff", False, False, "role_changed", True, True),
        ("barangay_staff", False, False, "review_required", False, True),
        ("system_admin", False, False, "review_required", False, False),
        ("barangay_staff", True, False, None, False, False),
        ("barangay_staff", False, True, None, False, False),
        ("barangay_staff", False, False, None, False, False),
    ],
)
def test_directory_reactivation_eligibility(role, active, pending, reason, has_timestamp, expected):
    user = User.objects.create(
        username="synthetic-directory-account",
        is_active=active,
    )

    user.set_unusable_password()
    user.save(update_fields=["password"])

    AccountAuthorization.objects.create(
        account=user,
        role=role,
        initial_activation_pending=pending,
        inactive_reason=reason,
        inactive_since=timezone.now() if has_timestamp else None,
    )

    user = User.objects.get(pk=user.pk)
    data = directory_data(user)

    assert data["managed"] is True
    assert data["inactive_reason"] == reason
    assert data["initial_activation_pending"] is pending
    assert data["reactivation_eligible"] is expected


@pytest.mark.django_db
def test_unmanaged_directory_account_is_not_eligible():
    user = User.objects.create(
        username="synthetic-unmanaged-account",
        is_active=False,
    )

    data = directory_data(user)

    assert data["managed"] is False
    assert data["protected"] is True
    assert data["inactive_reason"] is None
    assert data["reactivation_eligible"] is False


@pytest.mark.django_db
@pytest.mark.parametrize("privilege", ["is_staff", "is_superuser"])
def test_legacy_privileged_directory_account_is_not_eligible(privilege):
    user = User.objects.create(
        username="synthetic-privileged-account",
        is_active=False,
        **{privilege: True},
    )

    AccountAuthorization.objects.create(
        account=user,
        role="barangay_staff",
        inactive_reason="deactivated",
        inactive_since=timezone.now(),
    )

    user = User.objects.get(pk=user.pk)
    data = directory_data(user)

    assert data["protected"] is True
    assert data["reactivation_eligible"] is False


@pytest.mark.django_db
@pytest.mark.parametrize(
    "restriction",
    ["group", "direct_permission", "administrator_mfa"],
)
def test_directory_security_exclusions(restriction):
    from django.contrib.auth.models import Group, Permission

    from accounts.models import AdministratorMFA

    user = User.objects.create(
        username="synthetic-restricted-account",
        is_active=False,
    )

    state = AccountAuthorization.objects.create(
        account=user,
        role="barangay_staff",
        inactive_reason="deactivated",
        inactive_since=timezone.now(),
    )

    assert directory_data(user)["reactivation_eligible"] is True

    if restriction == "group":
        group = Group.objects.create(name="Synthetic legacy group")
        user.groups.add(group)
    elif restriction == "direct_permission":
        permission = Permission.objects.order_by("pk").first()
        assert permission is not None
        user.user_permissions.add(permission)
    else:
        AdministratorMFA.objects.create(
            authorization=state,
            encrypted_secret=b"synthetic-test-placeholder",
        )

    data = directory_data(user)

    assert data["reactivation_eligible"] is False
    assert data["inactive_reason"] == "deactivated"
    assert data["is_active"] is False
