"""Database-backed authorization and queryset isolation tests."""

from types import SimpleNamespace

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.exceptions import PermissionDenied

from profiling.models import FormDefinition, Resident

from .api_authorization import scope_queryset
from .capabilities import Capability, Role
from .models import AccountAuthorization, CapabilityGrant


class DatabaseScopeTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = get_user_model().objects.create_user(
            username="synthetic_scope_staff",
        )

        cls.authorization = AccountAuthorization.objects.create(
            account=cls.user,
            role=Role.BARANGAY_STAFF,
        )

        form = FormDefinition.objects.create(
            module=FormDefinition.Module.RESIDENTS,
            name="Synthetic authorization form",
            created_by=cls.user,
        )

        cls.first = Resident.objects.create(
            form_definition=form,
            given_name="Synthetic First",
            family_name="Scope Test",
            created_by=cls.user,
        )

        cls.second = Resident.objects.create(
            form_definition=form,
            given_name="Synthetic Second",
            family_name="Scope Test",
            created_by=cls.user,
        )

    def setUp(self):
        self.request = SimpleNamespace(user=self.user)

    def grant(self, resident=None, resource="resident"):
        return CapabilityGrant.objects.create(
            authorization=self.authorization,
            capability=Capability.RESIDENT_VIEW,
            resource=resource if resident is not None else "",
            record_id=resident.pk if resident is not None else None,
        )

    def visible_ids(self, queryset=None):
        if queryset is None:
            queryset = Resident.objects.all()

        result = scope_queryset(
            self.request,
            queryset,
            Capability.RESIDENT_VIEW,
            resource="resident",
        )

        return set(result.values_list("pk", flat=True))

    def test_no_grant_denies_access(self):
        with self.assertRaises(PermissionDenied):
            self.visible_ids()

    def test_record_grant_excludes_unrelated_resident(self):
        self.grant(self.first)
        self.assertEqual(self.visible_ids(), {self.first.pk})

    def test_multiple_grants_include_only_authorized_records(self):
        self.grant(self.first)
        self.grant(self.second)

        self.assertEqual(
            self.visible_ids(),
            {self.first.pk, self.second.pk},
        )

    def test_global_grant_allows_registry(self):
        self.grant()

        self.assertEqual(
            self.visible_ids(),
            {self.first.pk, self.second.pk},
        )

    def test_existing_queryset_filters_are_preserved(self):
        self.grant(self.first)

        queryset = Resident.objects.filter(pk=self.second.pk)

        self.assertEqual(self.visible_ids(queryset), set())

    def test_wrong_resource_grant_denied(self):
        self.grant(self.first, resource="household")

        with self.assertRaises(PermissionDenied):
            self.visible_ids()

    def test_revoked_grant_denies_next_query(self):
        grant = self.grant(self.first)

        self.assertEqual(self.visible_ids(), {self.first.pk})

        grant.delete()

        with self.assertRaises(PermissionDenied):
            self.visible_ids()

    def test_deactivated_account_denied(self):
        self.grant(self.first)

        get_user_model().objects.filter(
            pk=self.user.pk,
        ).update(is_active=False)

        with self.assertRaises(PermissionDenied):
            self.visible_ids()
