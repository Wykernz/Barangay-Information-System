"""Tests for the reusable API authorization foundation."""

from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from rest_framework.exceptions import PermissionDenied

from .api_authorization import (
    require_all_capabilities,
    require_capability,
    require_record_capability,
    scope_queryset,
)
from .authorization import Grant, Principal, RecordScope
from .capabilities import Capability, Role


class ApiAuthorizationTests(TestCase):
    def setUp(self):
        self.request = SimpleNamespace(user=object())
        self.record_id = uuid4()
        self.scope = RecordScope("resident", self.record_id)
        self.queryset = Mock()

        patcher = patch("accounts.api_authorization.load_principal")
        self.loader = patcher.start()
        self.addCleanup(patcher.stop)

    def principal(self, role=Role.BARANGAY_STAFF, grants=(), active=True):
        self.loader.return_value = Principal(
            account_id=1,
            role=role,
            authenticated=True,
            active=active,
            grants=frozenset(grants),
        )

    def test_missing_principal_denied(self):
        self.loader.return_value = None
        with self.assertRaises(PermissionDenied):
            require_capability(self.request, Capability.RESIDENT_VIEW)

    def test_default_admin_capability_allowed(self):
        self.principal(Role.BARANGAY_ADMIN)
        require_capability(self.request, Capability.RESIDENT_VIEW)
        self.loader.assert_called_once_with(self.request.user)

    def test_unknown_capability_denied(self):
        self.principal(Role.BARANGAY_ADMIN)
        with self.assertRaises(PermissionDenied):
            require_capability(self.request, "unknown")

    def test_restricted_capability_denied_without_grant(self):
        self.principal()
        with self.assertRaises(PermissionDenied):
            require_capability(self.request, Capability.RESIDENT_VIEW)

    def test_global_grant_allowed(self):
        self.principal(grants=[Grant(Capability.RESIDENT_VIEW)])
        require_capability(self.request, Capability.RESIDENT_VIEW)

    def test_record_grant_cannot_authorize_unscoped_operation(self):
        self.principal(grants=[Grant(Capability.RESIDENT_VIEW, self.scope)])
        with self.assertRaises(PermissionDenied):
            require_capability(self.request, Capability.RESIDENT_VIEW)

    def test_matching_record_allowed(self):
        self.principal(grants=[Grant(Capability.RESIDENT_VIEW, self.scope)])
        require_record_capability(
            self.request,
            Capability.RESIDENT_VIEW,
            resource="resident",
            record_id=self.record_id,
        )

    def test_different_record_denied(self):
        self.principal(grants=[Grant(Capability.RESIDENT_VIEW, self.scope)])
        with self.assertRaises(PermissionDenied):
            require_record_capability(
                self.request,
                Capability.RESIDENT_VIEW,
                resource="resident",
                record_id=uuid4(),
            )

    def test_different_resource_denied(self):
        self.principal(grants=[Grant(Capability.RESIDENT_VIEW, self.scope)])
        with self.assertRaises(PermissionDenied):
            require_record_capability(
                self.request,
                Capability.RESIDENT_VIEW,
                resource="household",
                record_id=self.record_id,
            )

    def test_malformed_record_identifier_denied(self):
        self.principal(Role.BARANGAY_ADMIN)
        with self.assertRaises(PermissionDenied):
            require_record_capability(
                self.request,
                Capability.RESIDENT_VIEW,
                resource="resident",
                record_id="invalid",
            )

    def test_inactive_principal_denied(self):
        self.principal(Role.BARANGAY_ADMIN, active=False)
        with self.assertRaises(PermissionDenied):
            require_capability(self.request, Capability.RESIDENT_VIEW)

    def test_prohibited_capability_cannot_be_granted(self):
        self.principal(grants=[Grant(Capability.ACCOUNT_CREATE)])
        with self.assertRaises(PermissionDenied):
            require_capability(self.request, Capability.ACCOUNT_CREATE)

    def test_default_access_preserves_queryset(self):
        self.principal(Role.BARANGAY_ADMIN)
        result = scope_queryset(
            self.request,
            self.queryset,
            Capability.RESIDENT_VIEW,
            resource="resident",
        )
        self.assertIs(result, self.queryset)
        self.queryset.filter.assert_not_called()

    def test_global_grant_preserves_queryset(self):
        self.principal(grants=[Grant(Capability.RESIDENT_VIEW)])
        result = scope_queryset(
            self.request,
            self.queryset,
            Capability.RESIDENT_VIEW,
            resource="resident",
        )
        self.assertIs(result, self.queryset)

    def test_record_grants_filter_queryset(self):
        self.principal(
            grants=[
                Grant(Capability.RESIDENT_VIEW, self.scope),
                Grant(
                    Capability.RESIDENT_VIEW,
                    RecordScope("household", uuid4()),
                ),
                Grant(
                    Capability.RESIDENT_UPDATE,
                    RecordScope("resident", uuid4()),
                ),
            ]
        )
        result = scope_queryset(
            self.request,
            self.queryset,
            Capability.RESIDENT_VIEW,
            resource="resident",
        )
        self.queryset.filter.assert_called_once_with(pk__in={self.record_id})
        self.assertIs(result, self.queryset.filter.return_value)

    def test_no_matching_scope_denies_queryset(self):
        self.principal(grants=[Grant(Capability.RESIDENT_VIEW, self.scope)])
        with self.assertRaises(PermissionDenied):
            scope_queryset(
                self.request,
                self.queryset,
                Capability.RESIDENT_VIEW,
                resource="household",
            )

    def test_prohibited_queryset_access_denied(self):
        self.principal(Role.SYSTEM_ADMIN)
        with self.assertRaises(PermissionDenied):
            scope_queryset(
                self.request,
                self.queryset,
                Capability.RESIDENT_VIEW,
                resource="resident",
            )

    def test_all_capabilities_required(self):
        self.principal(grants=[Grant(Capability.RESIDENT_VIEW, self.scope)])
        with self.assertRaises(PermissionDenied):
            require_all_capabilities(
                self.request,
                [Capability.RESIDENT_VIEW, Capability.RESIDENT_UPDATE],
                scope=self.scope,
            )

    def test_multiple_matching_capabilities_allowed(self):
        self.principal(
            grants=[
                Grant(Capability.RESIDENT_VIEW, self.scope),
                Grant(Capability.RESIDENT_UPDATE, self.scope),
            ]
        )
        require_all_capabilities(
            self.request,
            [Capability.RESIDENT_VIEW, Capability.RESIDENT_UPDATE],
            scope=self.scope,
        )
        self.loader.assert_called_once_with(self.request.user)

    def test_empty_capability_requirement_denied(self):
        self.principal(Role.BARANGAY_ADMIN)
        with self.assertRaises(PermissionDenied):
            require_all_capabilities(self.request, [])

    def test_authorization_reloads_current_principal(self):
        self.principal(grants=[Grant(Capability.RESIDENT_VIEW)])
        require_capability(self.request, Capability.RESIDENT_VIEW)

        self.principal()
        with self.assertRaises(PermissionDenied):
            require_capability(self.request, Capability.RESIDENT_VIEW)

        self.assertEqual(self.loader.call_count, 2)

    def test_inactive_scoped_principal_denied(self):
        self.principal(
            grants=[Grant(Capability.RESIDENT_VIEW, self.scope)],
            active=False,
        )
        with self.assertRaises(PermissionDenied):
            scope_queryset(
                self.request,
                self.queryset,
                Capability.RESIDENT_VIEW,
                resource="resident",
            )
        self.queryset.filter.assert_not_called()

    def test_unauthenticated_scoped_principal_denied(self):
        self.loader.return_value = Principal(
            account_id=1,
            role=Role.BARANGAY_STAFF,
            authenticated=False,
            active=True,
            grants=frozenset({Grant(Capability.RESIDENT_VIEW, self.scope)}),
        )
        with self.assertRaises(PermissionDenied):
            scope_queryset(
                self.request,
                self.queryset,
                Capability.RESIDENT_VIEW,
                resource="resident",
            )
        self.queryset.filter.assert_not_called()

    def test_invalid_scoped_account_identifier_denied(self):
        self.loader.return_value = Principal(
            account_id=0,
            role=Role.BARANGAY_STAFF,
            authenticated=True,
            active=True,
            grants=frozenset({Grant(Capability.RESIDENT_VIEW, self.scope)}),
        )
        with self.assertRaises(PermissionDenied):
            scope_queryset(
                self.request,
                self.queryset,
                Capability.RESIDENT_VIEW,
                resource="resident",
            )
        self.queryset.filter.assert_not_called()

    def test_malformed_scoped_grants_denied(self):
        self.loader.return_value = Principal(
            account_id=1,
            role=Role.BARANGAY_STAFF,
            authenticated=True,
            active=True,
            grants=frozenset(
                {
                    Grant(Capability.RESIDENT_VIEW, self.scope),
                    "invalid-grant",
                }
            ),
        )
        with self.assertRaises(PermissionDenied):
            scope_queryset(
                self.request,
                self.queryset,
                Capability.RESIDENT_VIEW,
                resource="resident",
            )
        self.queryset.filter.assert_not_called()

    def test_malformed_principal_denied_for_queryset(self):
        self.loader.return_value = object()

        with self.assertRaises(PermissionDenied):
            scope_queryset(
                self.request,
                self.queryset,
                Capability.RESIDENT_VIEW,
                resource="resident",
            )
        self.queryset.filter.assert_not_called()
