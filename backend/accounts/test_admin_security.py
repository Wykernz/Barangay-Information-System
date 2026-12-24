"""Isolated administrator security regression tests."""

from datetime import timedelta
from unittest.mock import patch

from django.core.exceptions import ValidationError
from django.test import RequestFactory, TestCase
from rest_framework.exceptions import PermissionDenied

from .activation import (
    activation_tokens,
    complete_activation,
    issue_activation,
)
from .admin_services import (
    change_account_role,
    deactivate_account,
    revoke_account_sessions,
)
from .capabilities import Role
from .models import AccountAuthorization, User
from .session_security import (
    authorization_session_is_valid,
    bind_authorization_session,
)
from .staff_identities import assign_initial_staff_role, create_staff_identity


class SyntheticSession(dict):
    def cycle_key(self):
        pass


class AdministratorSecurityTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.admin = User.objects.create_user(
            username="synthetic_system_admin",
        )

        AccountAuthorization.objects.create(
            account=cls.admin,
            role=Role.SYSTEM_ADMIN,
        )

        cls.staff = User.objects.create_user(
            username="synthetic_staff",
        )

        AccountAuthorization.objects.create(
            account=cls.staff,
            role=Role.BARANGAY_STAFF,
        )

    def provision(self, actor=None, role=Role.BARANGAY_STAFF):
        user = create_staff_identity(
            actor=actor or self.admin,
            username="synthetic_new_staff",
            display_name="Synthetic Staff",
        )
        return assign_initial_staff_role(
            actor=actor or self.admin, account_id=user.pk, role=role, expected_revision="1"
        )

    def existing_pending(self):
        user = User.objects.create_user(username="synthetic-existing-pending", is_active=False)
        AccountAuthorization.objects.create(
            account=user,
            role=Role.BARANGAY_STAFF,
            provisioning_origin="existing",
            initial_activation_pending=True,
        )
        return user

    def test_provision_creates_inactive_account(self):
        user = self.provision()

        self.assertFalse(user.is_active)
        self.assertFalse(user.has_usable_password())
        self.assertFalse(user.is_superuser)
        self.assertFalse(user.is_staff)

    def test_staff_cannot_provision(self):
        with self.assertRaises(PermissionDenied):
            self.provision(actor=self.staff)

    def test_admin_promotion_blocked(self):
        with self.assertRaises(ValidationError):
            self.provision(role=Role.SYSTEM_ADMIN)

    def test_self_deactivation_blocked(self):
        with self.assertRaises(PermissionDenied):
            deactivate_account(
                actor=self.admin,
                account_id=self.admin.pk,
            )

    def test_self_role_change_blocked(self):
        with self.assertRaises(PermissionDenied):
            change_account_role(
                actor=self.admin,
                account_id=self.admin.pk,
                expected_revision=str(
                    AccountAuthorization.objects.get(account_id=self.admin.pk).revision
                ),
                role=Role.BARANGAY_STAFF,
            )

    def test_role_change_disables_account(self):
        change_account_role(
            actor=self.admin,
            account_id=self.staff.pk,
            expected_revision=str(
                AccountAuthorization.objects.get(account_id=self.staff.pk).revision
            ),
            role=Role.HEALTH_WORKER,
        )

        self.staff.refresh_from_db()

        self.assertFalse(self.staff.is_active)

        state = AccountAuthorization.objects.get(
            account=self.staff,
        )

        self.assertEqual(state.role, Role.HEALTH_WORKER)
        self.assertEqual(state.revision, 2)

    def test_deactivation_increments_revision(self):
        deactivate_account(
            actor=self.admin,
            account_id=self.staff.pk,
        )

        self.staff.refresh_from_db()
        self.assertFalse(self.staff.is_active)

        state = AccountAuthorization.objects.get(
            account=self.staff,
        )

        self.assertEqual(state.revision, 2)

    def test_activation_establishes_password(self):
        user = self.existing_pending()

        token = issue_activation(
            actor=self.admin,
            account_id=user.pk,
        )

        complete_activation(
            account_id=user.pk,
            token=token,
            password="Synthetic-Activation!9274",
        )

        user.refresh_from_db()

        self.assertTrue(user.is_active)
        self.assertTrue(user.check_password("Synthetic-Activation!9274"))

    def test_activation_token_cannot_be_reused(self):
        user = self.existing_pending()

        token = issue_activation(
            actor=self.admin,
            account_id=user.pk,
        )

        complete_activation(
            account_id=user.pk,
            token=token,
            password="Synthetic-Activation!9274",
        )

        with self.assertRaises(ValidationError):
            complete_activation(
                account_id=user.pk,
                token=token,
                password="Synthetic-Replacement!9274",
            )

    def test_reissued_token_invalidates_previous_token(self):
        user = self.existing_pending()

        previous = issue_activation(
            actor=self.admin,
            account_id=user.pk,
        )

        current = issue_activation(
            actor=self.admin,
            account_id=user.pk,
        )

        user.refresh_from_db()

        self.assertFalse(activation_tokens.check_token(user, previous))
        self.assertTrue(activation_tokens.check_token(user, current))

    def test_activation_expires(self):
        user = self.existing_pending()

        token = issue_activation(
            actor=self.admin,
            account_id=user.pk,
        )

        user.refresh_from_db()

        future = activation_tokens._now() + timedelta(minutes=16)

        with patch.object(
            activation_tokens,
            "_now",
            return_value=future,
        ):
            self.assertFalse(activation_tokens.check_token(user, token))

    def test_session_revision_binding_and_revocation(self):
        self.staff.set_password("Synthetic-Session-Test!9274")
        self.staff.save(update_fields=["password"])
        self.assertTrue(self.staff.has_usable_password())

        request = RequestFactory().get("/synthetic/")
        request.user = self.staff
        request.session = SyntheticSession()

        self.assertFalse(authorization_session_is_valid(request))

        self.assertTrue(bind_authorization_session(request))

        self.assertTrue(authorization_session_is_valid(request))

        revoke_account_sessions(
            actor=self.admin,
            account_id=self.staff.pk,
        )

        self.assertFalse(authorization_session_is_valid(request))
