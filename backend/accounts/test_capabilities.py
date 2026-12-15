"""Regression tests for the explicit role policy."""

from unittest import TestCase

from .capabilities import (
    ROLE_ALLOWED,
    ROLE_RESTRICTED,
    Capability,
    Decision,
    Role,
    policy_decision,
)


class CapabilityPolicyTests(TestCase):
    def test_four_roles_are_defined(self):
        self.assertEqual(len(Role), 4)
        self.assertEqual(set(ROLE_ALLOWED), set(Role))
        self.assertEqual(set(ROLE_RESTRICTED), set(Role))

    def test_unknown_roles_are_denied(self):
        self.assertEqual(
            policy_decision("unknown", Capability.RESIDENT_VIEW),
            Decision.DENIED,
        )

    def test_unknown_capabilities_are_denied(self):
        for role in Role:
            with self.subTest(role=role):
                self.assertEqual(
                    policy_decision(role, "unknown.permission"),
                    Decision.DENIED,
                )

    def test_legacy_role_is_not_implicitly_promoted(self):
        self.assertEqual(
            policy_decision(
                "healthcare_admin",
                Capability.ACCOUNT_CREATE,
            ),
            Decision.DENIED,
        )

    def test_invalid_values_are_denied(self):
        self.assertEqual(
            policy_decision(None, None),
            Decision.DENIED,
        )

    def test_allowed_and_restricted_do_not_overlap(self):
        for role in Role:
            with self.subTest(role=role):
                self.assertFalse(ROLE_ALLOWED[role] & ROLE_RESTRICTED[role])

    def test_every_policy_has_a_valid_decision(self):
        for role in Role:
            for capability in Capability:
                with self.subTest(role=role, capability=capability):
                    self.assertIsInstance(
                        policy_decision(role, capability),
                        Decision,
                    )

    def test_only_system_admin_can_manage_accounts(self):
        capabilities = (
            Capability.ACCOUNT_CREATE,
            Capability.ACCOUNT_ASSIGN_ROLE,
            Capability.ACCOUNT_DEACTIVATE,
            Capability.ACCOUNT_RECOVER,
            Capability.SESSION_REVOKE,
            Capability.SECURITY_MANAGE,
        )

        for role in Role:
            for capability in capabilities:
                with self.subTest(role=role, capability=capability):
                    expected = Decision.ALLOWED if role == Role.SYSTEM_ADMIN else Decision.DENIED
                    self.assertEqual(
                        policy_decision(role, capability),
                        expected,
                    )

    def test_system_admin_has_no_operational_access(self):
        for capability in (
            Capability.RESIDENT_VIEW,
            Capability.RESIDENT_CREATE,
            Capability.HOUSEHOLD_MANAGE,
            Capability.GIS_VIEW,
            Capability.HEALTH_VIEW,
            Capability.RESIDENT_EXPORT,
            Capability.OFFLINE_PREPARE,
        ):
            with self.subTest(capability=capability):
                self.assertEqual(
                    policy_decision(Role.SYSTEM_ADMIN, capability),
                    Decision.DENIED,
                )

    def test_barangay_admin_health_access_is_restricted(self):
        for capability in (
            Capability.HEALTH_VIEW,
            Capability.HEALTH_CREATE,
            Capability.HEALTH_UPDATE,
            Capability.HEALTH_LOOKUP,
            Capability.HEALTH_REPORT,
            Capability.HEALTH_EXPORT,
        ):
            with self.subTest(capability=capability):
                self.assertEqual(
                    policy_decision(Role.BARANGAY_ADMIN, capability),
                    Decision.RESTRICTED,
                )

    def test_staff_has_no_health_access(self):
        for capability in Capability:
            if capability.value.startswith("health."):
                with self.subTest(capability=capability):
                    self.assertEqual(
                        policy_decision(
                            Role.BARANGAY_STAFF,
                            capability,
                        ),
                        Decision.DENIED,
                    )

    def test_staff_operational_access_is_restricted(self):
        for capability in (
            Capability.RESIDENT_VIEW,
            Capability.RESIDENT_CREATE,
            Capability.RESIDENT_UPDATE,
            Capability.HOUSEHOLD_MANAGE,
            Capability.GIS_CAPTURE,
        ):
            with self.subTest(capability=capability):
                self.assertEqual(
                    policy_decision(Role.BARANGAY_STAFF, capability),
                    Decision.RESTRICTED,
                )

    def test_staff_cannot_approve_or_archive_records(self):
        for capability in (
            Capability.RESIDENT_VERIFY,
            Capability.RESIDENT_ARCHIVE,
            Capability.RESIDENT_RESTORE,
            Capability.HOUSING_ARCHIVE,
            Capability.HOUSING_RESTORE,
            Capability.FORM_ACTIVATE,
            Capability.FORM_ARCHIVE,
            Capability.FORM_CLASSIFY,
            Capability.GIS_BOUNDARY_APPROVE,
        ):
            with self.subTest(capability=capability):
                self.assertEqual(
                    policy_decision(Role.BARANGAY_STAFF, capability),
                    Decision.DENIED,
                )

    def test_health_worker_is_operationally_isolated(self):
        for capability in (
            Capability.RESIDENT_CREATE,
            Capability.RESIDENT_UPDATE,
            Capability.HOUSEHOLD_MANAGE,
            Capability.FAMILY_MANAGE,
            Capability.HOUSING_MANAGE,
            Capability.GIS_VIEW,
            Capability.OFFLINE_PREPARE,
            Capability.REPORT_GENERATE,
        ):
            with self.subTest(capability=capability):
                self.assertEqual(
                    policy_decision(Role.HEALTH_WORKER, capability),
                    Decision.DENIED,
                )

    def test_health_worker_has_minimum_lookup_policy(self):
        self.assertEqual(
            policy_decision(
                Role.HEALTH_WORKER,
                Capability.HEALTH_LOOKUP,
            ),
            Decision.ALLOWED,
        )

    def test_sensitive_access_is_never_automatically_allowed(self):
        for role in Role:
            for capability in (
                Capability.RESIDENT_SENSITIVE_VIEW,
                Capability.RESIDENT_SENSITIVE_UPDATE,
                Capability.HEALTH_VIEW,
                Capability.HEALTH_EXPORT,
            ):
                with self.subTest(role=role, capability=capability):
                    self.assertNotEqual(
                        policy_decision(role, capability),
                        Decision.ALLOWED,
                    )

    def test_permanent_deletion_is_denied(self):
        for role in Role:
            for capability in (
                Capability.REGISTRY_DELETE,
                Capability.AUDIT_MODIFY,
            ):
                with self.subTest(role=role, capability=capability):
                    self.assertEqual(
                        policy_decision(role, capability),
                        Decision.DENIED,
                    )

    def test_offline_and_export_require_explicit_authorization(self):
        for role in Role:
            for capability in (
                Capability.OFFLINE_PREPARE,
                Capability.OFFLINE_SYNC,
                Capability.RESIDENT_EXPORT,
            ):
                with self.subTest(role=role, capability=capability):
                    self.assertNotEqual(
                        policy_decision(role, capability),
                        Decision.ALLOWED,
                    )
