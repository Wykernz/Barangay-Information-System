"""Unit tests for fail-closed authorization evaluation."""

from dataclasses import replace
from unittest import TestCase
from uuid import uuid4

from .authorization import Grant, Principal, RecordScope, is_authorized
from .capabilities import Capability, Role


class AuthorizationTests(TestCase):
    def setUp(self):
        self.staff = Principal(
            account_id=1,
            role=Role.BARANGAY_STAFF,
            authenticated=True,
            active=True,
        )
        self.admin = replace(self.staff, role=Role.BARANGAY_ADMIN)
        self.system = replace(self.staff, role=Role.SYSTEM_ADMIN)
        self.worker = replace(self.staff, role=Role.HEALTH_WORKER)

        self.record = RecordScope("resident", uuid4())
        self.other_record = RecordScope("resident", uuid4())

    def test_missing_principal_denied(self):
        self.assertFalse(is_authorized(None, Capability.RESIDENT_VIEW))

    def test_inactive_account_denied(self):
        principal = replace(self.admin, active=False)
        self.assertFalse(is_authorized(principal, Capability.RESIDENT_VIEW))

    def test_unauthenticated_account_denied(self):
        principal = replace(self.admin, authenticated=False)
        self.assertFalse(is_authorized(principal, Capability.RESIDENT_VIEW))

    def test_invalid_account_id_denied(self):
        for value in (0, -1, True, None):
            with self.subTest(value=value):
                principal = replace(self.admin, account_id=value)
                self.assertFalse(is_authorized(principal, Capability.RESIDENT_VIEW))

    def test_unknown_role_denied(self):
        principal = replace(self.admin, role="unknown")
        self.assertFalse(is_authorized(principal, Capability.RESIDENT_VIEW))

    def test_unknown_capability_denied(self):
        self.assertFalse(is_authorized(self.admin, "unknown.capability"))

    def test_admin_default_capability_allowed(self):
        self.assertTrue(is_authorized(self.admin, Capability.RESIDENT_VIEW))

    def test_restricted_capability_without_grant_denied(self):
        self.assertFalse(is_authorized(self.staff, Capability.RESIDENT_VIEW))

    def test_explicit_global_grant_allowed(self):
        principal = replace(
            self.staff,
            grants=frozenset({Grant(Capability.RESIDENT_VIEW)}),
        )
        self.assertTrue(is_authorized(principal, Capability.RESIDENT_VIEW))

    def test_matching_record_grant_allowed(self):
        principal = replace(
            self.staff,
            grants=frozenset({Grant(Capability.RESIDENT_VIEW, self.record)}),
        )
        self.assertTrue(
            is_authorized(
                principal,
                Capability.RESIDENT_VIEW,
                scope=self.record,
            )
        )

    def test_unrelated_record_denied(self):
        principal = replace(
            self.staff,
            grants=frozenset({Grant(Capability.RESIDENT_VIEW, self.record)}),
        )
        self.assertFalse(
            is_authorized(
                principal,
                Capability.RESIDENT_VIEW,
                scope=self.other_record,
            )
        )

    def test_record_grant_cannot_authorize_unscoped_request(self):
        principal = replace(
            self.staff,
            grants=frozenset({Grant(Capability.RESIDENT_VIEW, self.record)}),
        )
        self.assertFalse(is_authorized(principal, Capability.RESIDENT_VIEW))

    def test_record_resource_must_match(self):
        principal = replace(
            self.staff,
            grants=frozenset({Grant(Capability.RESIDENT_VIEW, self.record)}),
        )
        wrong_resource = RecordScope("household", self.record.record_id)
        self.assertFalse(
            is_authorized(
                principal,
                Capability.RESIDENT_VIEW,
                scope=wrong_resource,
            )
        )

    def test_read_grant_does_not_authorize_update(self):
        principal = replace(
            self.staff,
            grants=frozenset({Grant(Capability.RESIDENT_VIEW)}),
        )
        self.assertFalse(is_authorized(principal, Capability.RESIDENT_UPDATE))

    def test_staff_cannot_gain_account_administration(self):
        principal = replace(
            self.staff,
            grants=frozenset({Grant(Capability.ACCOUNT_ASSIGN_ROLE)}),
        )
        self.assertFalse(is_authorized(principal, Capability.ACCOUNT_ASSIGN_ROLE))

    def test_system_admin_cannot_gain_resident_access(self):
        principal = replace(
            self.system,
            grants=frozenset({Grant(Capability.RESIDENT_VIEW)}),
        )
        self.assertFalse(is_authorized(principal, Capability.RESIDENT_VIEW))

    def test_staff_cannot_gain_health_access(self):
        principal = replace(
            self.staff,
            grants=frozenset({Grant(Capability.HEALTH_VIEW)}),
        )
        self.assertFalse(is_authorized(principal, Capability.HEALTH_VIEW))

    def test_health_worker_cannot_gain_gis_access(self):
        principal = replace(
            self.worker,
            grants=frozenset({Grant(Capability.GIS_VIEW)}),
        )
        self.assertFalse(is_authorized(principal, Capability.GIS_VIEW))

    def test_admin_health_access_requires_grant(self):
        self.assertFalse(is_authorized(self.admin, Capability.HEALTH_VIEW))
        principal = replace(
            self.admin,
            grants=frozenset({Grant(Capability.HEALTH_VIEW)}),
        )
        self.assertTrue(is_authorized(principal, Capability.HEALTH_VIEW))

    def test_permanent_deletion_denied_for_every_role(self):
        for role in Role:
            principal = replace(
                self.staff,
                role=role,
                grants=frozenset({Grant(Capability.REGISTRY_DELETE)}),
            )
            with self.subTest(role=role):
                self.assertFalse(is_authorized(principal, Capability.REGISTRY_DELETE))

    def test_malformed_scope_denied(self):
        self.assertFalse(
            is_authorized(
                self.admin,
                Capability.RESIDENT_VIEW,
                scope="invalid",
            )
        )

    def test_malformed_grants_denied(self):
        principal = replace(
            self.admin,
            grants=frozenset({"resident.view"}),
        )
        self.assertFalse(is_authorized(principal, Capability.RESIDENT_VIEW))

    def test_revoked_grant_no_longer_authorizes(self):
        principal = replace(
            self.staff,
            grants=frozenset({Grant(Capability.RESIDENT_VIEW)}),
        )
        self.assertTrue(is_authorized(principal, Capability.RESIDENT_VIEW))
        principal = replace(principal, grants=frozenset())
        self.assertFalse(is_authorized(principal, Capability.RESIDENT_VIEW))
