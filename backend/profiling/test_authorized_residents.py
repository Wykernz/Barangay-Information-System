"""Isolated endpoint tests for capability-protected resident reads."""

from uuid import uuid4

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIRequestFactory, force_authenticate

from accounts.capabilities import Capability, Role
from accounts.models import AccountAuthorization, CapabilityGrant

from .authorized_residents import AuthorizedResidentViewSet
from .models import FormDefinition, Resident


class AuthorizedResidentTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = get_user_model().objects.create_user(
            username="synthetic_resident_reader",
        )

        cls.authorization = AccountAuthorization.objects.create(
            account=cls.user,
            role=Role.BARANGAY_STAFF,
        )

        form = FormDefinition.objects.create(
            module=FormDefinition.Module.RESIDENTS,
            name="Synthetic resident authorization form",
            status=FormDefinition.Status.ACTIVE,
            created_by=cls.user,
        )

        cls.first = Resident.objects.create(
            form_definition=form,
            given_name="Visible",
            family_name="Synthetic",
            contact_number="00000000000",
            email="private@example.invalid",
            values={"private_value": "synthetic confidential data"},
            created_by=cls.user,
        )

        cls.second = Resident.objects.create(
            form_definition=form,
            given_name="Hidden",
            family_name="Synthetic",
            created_by=cls.user,
        )

    def setUp(self):
        self.factory = APIRequestFactory()

    def grant(self, resident=None):
        return CapabilityGrant.objects.create(
            authorization=self.authorization,
            capability=Capability.RESIDENT_VIEW,
            resource="resident" if resident is not None else "",
            record_id=resident.pk if resident is not None else None,
        )

    def set_role(self, role):
        self.authorization.role = role
        self.authorization.save(update_fields=["role"])

    def list_response(self, params=None, authenticated=True):
        request = self.factory.get("/synthetic/residents/", params or {})

        if authenticated:
            force_authenticate(request, user=self.user)

        view = AuthorizedResidentViewSet.as_view({"get": "list"})
        return view(request)

    def detail_response(self, pk):
        request = self.factory.get(f"/synthetic/residents/{pk}/")
        force_authenticate(request, user=self.user)

        view = AuthorizedResidentViewSet.as_view({"get": "retrieve"})
        return view(request, pk=pk)

    def visible_ids(self, response):
        self.assertEqual(response.status_code, 200)
        return {str(row["id"]) for row in response.data["results"]}

    def test_anonymous_directory_denied(self):
        response = self.list_response(authenticated=False)
        self.assertIn(response.status_code, (401, 403))

    def test_unassigned_account_denied(self):
        self.authorization.delete()
        self.assertEqual(self.list_response().status_code, 403)

    def test_staff_without_grant_denied(self):
        self.assertEqual(self.list_response().status_code, 403)

    def test_staff_directory_is_record_scoped(self):
        self.grant(self.first)
        response = self.list_response()

        self.assertEqual(self.visible_ids(response), {str(self.first.pk)})
        self.assertEqual(response.data["count"], 1)

    def test_staff_can_retrieve_authorized_record(self):
        self.grant(self.first)
        response = self.detail_response(self.first.pk)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(str(response.data["id"]), str(self.first.pk))

    def test_staff_cannot_retrieve_unrelated_record(self):
        self.grant(self.first)
        self.assertEqual(self.detail_response(self.second.pk).status_code, 404)

    def test_search_cannot_disclose_unrelated_record(self):
        self.grant(self.first)
        response = self.list_response({"search": "Hidden"})

        self.assertEqual(self.visible_ids(response), set())
        self.assertEqual(response.data["count"], 0)

    def test_search_preserves_authorized_record(self):
        self.grant(self.first)
        response = self.list_response({"search": "Visible"})

        self.assertEqual(self.visible_ids(response), {str(self.first.pk)})

    def test_archive_filter_preserves_scope(self):
        self.grant(self.first)
        Resident.objects.filter(pk=self.second.pk).update(is_archived=True)

        response = self.list_response({"is_archived": "true"})

        self.assertEqual(self.visible_ids(response), set())

    def test_barangay_admin_can_view_directory(self):
        self.set_role(Role.BARANGAY_ADMIN)

        self.assertEqual(
            self.visible_ids(self.list_response()),
            {str(self.first.pk), str(self.second.pk)},
        )

    def test_system_admin_cannot_view_directory(self):
        self.set_role(Role.SYSTEM_ADMIN)
        self.assertEqual(self.list_response().status_code, 403)

    def test_superuser_status_does_not_bypass_capabilities(self):
        self.user.is_superuser = True
        self.user.save(update_fields=["is_superuser"])

        self.assertEqual(self.list_response().status_code, 403)

    def test_health_worker_without_grant_denied(self):
        self.set_role(Role.HEALTH_WORKER)
        self.assertEqual(self.list_response().status_code, 403)

    def test_revocation_applies_to_next_request(self):
        grant = self.grant(self.first)

        self.assertEqual(self.list_response().status_code, 200)

        grant.delete()

        self.assertEqual(self.list_response().status_code, 403)

    def test_deactivated_account_denied(self):
        self.grant(self.first)

        get_user_model().objects.filter(pk=self.user.pk).update(is_active=False)

        self.assertEqual(self.list_response().status_code, 403)

    def test_directory_omits_confidential_profile_fields(self):
        self.set_role(Role.BARANGAY_ADMIN)
        response = self.detail_response(self.first.pk)

        self.assertEqual(response.status_code, 200)

        self.assertEqual(
            set(response.data),
            {
                "id",
                "reference",
                "given_name",
                "middle_name",
                "family_name",
                "suffix",
                "is_archived",
            },
        )

    def test_unknown_resident_returns_not_found(self):
        self.set_role(Role.BARANGAY_ADMIN)
        self.assertEqual(self.detail_response(uuid4()).status_code, 404)
