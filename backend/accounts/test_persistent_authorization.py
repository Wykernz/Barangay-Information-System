"""Database-backed tests for explicit authorization state."""

from uuid import uuid4

from django.contrib.auth import get_user_model
from django.contrib.auth.models import AnonymousUser
from django.db import IntegrityError, transaction
from django.test import TestCase

from .authorization import RecordScope, is_authorized
from .capabilities import Capability, Role
from .models import AccountAuthorization, CapabilityGrant
from .principal_loader import load_principal


class PersistentAuthorizationTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="synthetic-authorization-user",
        )

    def assign(self, role=Role.BARANGAY_STAFF):
        return AccountAuthorization.objects.create(
            account=self.user,
            role=role,
        )

    def test_anonymous_account_denied(self):
        self.assertIsNone(load_principal(AnonymousUser()))

    def test_unassigned_account_denied(self):
        self.assertIsNone(load_principal(self.user))

    def test_managed_null_role_denied_even_with_active_legacy_privileges(self):
        from django.contrib.auth.models import Group

        AccountAuthorization.objects.create(
            account=self.user, role=None, provisioning_origin="staff_identity"
        )
        self.user.groups.add(Group.objects.create(name="Barangay Administrators"))
        self.user.is_active = True
        self.user.save(update_fields=["is_active"])
        self.assertIsNone(load_principal(self.user))

    def test_superuser_does_not_inherit_authorization(self):
        self.user.is_superuser = True
        self.user.save(update_fields=["is_superuser"])
        self.assertIsNone(load_principal(self.user))

    def test_one_role_per_account(self):
        self.assign()
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.assign(Role.SYSTEM_ADMIN)

    def test_unknown_role_rejected_by_database(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.assign("unknown")

    def test_zero_revision_rejected_by_database(self):
        state = self.assign()
        with self.assertRaises(IntegrityError), transaction.atomic():
            AccountAuthorization.objects.filter(pk=state.pk).update(
                revision=0,
            )

    def test_default_role_permission(self):
        self.assign(Role.BARANGAY_ADMIN)
        self.assertTrue(
            is_authorized(
                load_principal(self.user),
                Capability.RESIDENT_VIEW,
            )
        )

    def test_restricted_permission_requires_grant(self):
        self.assign()
        self.assertFalse(
            is_authorized(
                load_principal(self.user),
                Capability.RESIDENT_VIEW,
            )
        )

    def test_record_grant_is_loaded(self):
        state = self.assign()
        record_id = uuid4()

        CapabilityGrant.objects.create(
            authorization=state,
            capability=Capability.RESIDENT_VIEW,
            resource="resident",
            record_id=record_id,
        )

        principal = load_principal(self.user)

        self.assertTrue(
            is_authorized(
                principal,
                Capability.RESIDENT_VIEW,
                scope=RecordScope("resident", record_id),
            )
        )

        self.assertFalse(
            is_authorized(
                principal,
                Capability.RESIDENT_VIEW,
                scope=RecordScope("resident", uuid4()),
            )
        )

        self.assertFalse(is_authorized(principal, Capability.RESIDENT_VIEW))

    def test_revoked_grant_is_not_loaded(self):
        state = self.assign()

        grant = CapabilityGrant.objects.create(
            authorization=state,
            capability=Capability.RESIDENT_VIEW,
        )

        self.assertTrue(
            is_authorized(
                load_principal(self.user),
                Capability.RESIDENT_VIEW,
            )
        )

        grant.delete()

        self.assertFalse(
            is_authorized(
                load_principal(self.user),
                Capability.RESIDENT_VIEW,
            )
        )

    def test_fresh_account_deactivation_is_enforced(self):
        self.assign(Role.BARANGAY_ADMIN)

        get_user_model().objects.filter(pk=self.user.pk).update(
            is_active=False,
        )

        self.assertIsNone(load_principal(self.user))

    def test_prohibited_grant_fails_closed(self):
        state = self.assign()

        CapabilityGrant.objects.create(
            authorization=state,
            capability=Capability.ACCOUNT_ASSIGN_ROLE,
        )

        self.assertIsNone(load_principal(self.user))

    def test_unknown_capability_rejected_by_database(self):
        state = self.assign()

        with self.assertRaises(IntegrityError), transaction.atomic():
            CapabilityGrant.objects.create(
                authorization=state,
                capability="unknown",
            )

    def test_duplicate_global_grant_rejected(self):
        state = self.assign()

        values = {
            "authorization": state,
            "capability": Capability.RESIDENT_VIEW,
        }

        CapabilityGrant.objects.create(**values)

        with self.assertRaises(IntegrityError), transaction.atomic():
            CapabilityGrant.objects.create(**values)

    def test_duplicate_record_grant_rejected(self):
        state = self.assign()

        values = {
            "authorization": state,
            "capability": Capability.RESIDENT_VIEW,
            "resource": "resident",
            "record_id": uuid4(),
        }

        CapabilityGrant.objects.create(**values)

        with self.assertRaises(IntegrityError), transaction.atomic():
            CapabilityGrant.objects.create(**values)

    def test_incomplete_record_scope_rejected(self):
        state = self.assign()

        for resource, record_id in (
            ("resident", None),
            ("", uuid4()),
        ):
            with self.subTest(resource=resource):
                with self.assertRaises(IntegrityError), transaction.atomic():
                    CapabilityGrant.objects.create(
                        authorization=state,
                        capability=Capability.RESIDENT_VIEW,
                        resource=resource,
                        record_id=record_id,
                    )
