"""Isolated tests for protected resident registration and updates."""

from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIRequestFactory, force_authenticate

from accounts.capabilities import Capability, Role
from accounts.models import AccountAuthorization, CapabilityGrant

from .authorized_resident_writes import (
    AuthorizedResidentWriteViewSet,
)
from .models import FormDefinition, Resident, ResidentRevision


class AuthorizedResidentWriteTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = get_user_model().objects.create_user(
            username="synthetic_resident_writer",
        )

        cls.authorization = AccountAuthorization.objects.create(
            account=cls.user,
            role=Role.BARANGAY_STAFF,
        )

        form = FormDefinition.objects.create(
            module=FormDefinition.Module.RESIDENTS,
            name="Synthetic write authorization form",
            status=FormDefinition.Status.ACTIVE,
            created_by=cls.user,
        )

        cls.first = Resident.objects.create(
            form_definition=form,
            given_name="First",
            family_name="Synthetic",
            contact_number="00000000000",
            values={"private_value": "synthetic confidential value"},
            created_by=cls.user,
        )

        cls.second = Resident.objects.create(
            form_definition=form,
            given_name="Second",
            family_name="Synthetic",
            created_by=cls.user,
        )

    def setUp(self):
        self.factory = APIRequestFactory()
        self.payload = {
            "given_name": "New",
            "family_name": "Synthetic",
            "birth_date": "2000-06-15",
        }

    def set_role(self, role):
        self.authorization.role = role
        self.authorization.save(update_fields=["role"])

    def grant(self, capability, resident=None):
        return CapabilityGrant.objects.create(
            authorization=self.authorization,
            capability=capability,
            resource="resident" if resident is not None else "",
            record_id=resident.pk if resident is not None else None,
        )

    def allow_update(self, resident):
        self.grant(Capability.RESIDENT_VIEW, resident)
        self.grant(Capability.RESIDENT_UPDATE, resident)

    def create_response(self, payload=None, authenticated=True):
        request = self.factory.post(
            "/synthetic/residents/",
            self.payload if payload is None else payload,
            format="json",
        )

        if authenticated:
            force_authenticate(request, user=self.user)

        view = AuthorizedResidentWriteViewSet.as_view({"post": "create"})

        return view(request)

    def update_response(self, resident, payload):
        request = self.factory.patch(
            f"/synthetic/residents/{resident.pk}/",
            payload,
            format="json",
        )

        force_authenticate(request, user=self.user)

        view = AuthorizedResidentWriteViewSet.as_view({"patch": "partial_update"})

        return view(request, pk=resident.pk)

    def test_anonymous_registration_denied(self):
        response = self.create_response(authenticated=False)
        self.assertIn(response.status_code, (401, 403))
        self.assertEqual(Resident.objects.count(), 2)

    def test_unassigned_registration_denied(self):
        self.authorization.delete()
        self.assertEqual(self.create_response().status_code, 403)

    def test_staff_without_create_grant_denied(self):
        self.assertEqual(self.create_response().status_code, 403)

    def test_record_scoped_create_grant_cannot_register(self):
        self.grant(Capability.RESIDENT_CREATE, self.first)
        self.assertEqual(self.create_response().status_code, 403)

    def test_staff_with_global_create_grant_can_register(self):
        self.grant(Capability.RESIDENT_CREATE)

        response = self.create_response()
        self.assertEqual(response.status_code, 201)

        resident = Resident.objects.get(pk=response.data["id"])
        self.assertEqual(resident.created_by_id, self.user.pk)
        self.assertTrue(resident.reference.startswith("RES-"))
        self.assertEqual(resident.revisions.count(), 1)

    def test_barangay_admin_can_register(self):
        self.set_role(Role.BARANGAY_ADMIN)
        self.assertEqual(self.create_response().status_code, 201)

    def test_system_admin_cannot_register(self):
        self.set_role(Role.SYSTEM_ADMIN)
        self.assertEqual(self.create_response().status_code, 403)

    def test_health_worker_cannot_register(self):
        self.set_role(Role.HEALTH_WORKER)
        self.assertEqual(self.create_response().status_code, 403)

    def test_registration_requires_birthdate(self):
        self.set_role(Role.BARANGAY_ADMIN)
        self.payload.pop("birth_date")

        response = self.create_response()

        self.assertEqual(response.status_code, 400)
        self.assertEqual(Resident.objects.count(), 2)

    def test_registration_rejects_future_birthdate(self):
        self.set_role(Role.BARANGAY_ADMIN)
        self.payload["birth_date"] = (timezone.localdate() + timedelta(days=1)).isoformat()

        self.assertEqual(self.create_response().status_code, 400)

    def test_registration_rejects_confidential_fields(self):
        self.set_role(Role.BARANGAY_ADMIN)

        for field, value in (
            ("contact_number", "00000000000"),
            ("email", "private@example.invalid"),
            ("values", {"secret": "synthetic"}),
            ("photo", "unsupported"),
        ):
            with self.subTest(field=field):
                response = self.create_response({**self.payload, field: value})
                self.assertEqual(response.status_code, 400)

        self.assertEqual(Resident.objects.count(), 2)

    def test_registration_rejects_server_controlled_fields(self):
        self.set_role(Role.BARANGAY_ADMIN)

        for field, value in (
            ("created_by", self.user.pk),
            ("reference", "FORGED"),
            ("verification_status", "VERIFIED"),
            ("is_archived", True),
            ("form_definition", str(self.first.form_definition_id)),
        ):
            with self.subTest(field=field):
                response = self.create_response({**self.payload, field: value})
                self.assertEqual(response.status_code, 400)

        self.assertEqual(Resident.objects.count(), 2)

    def test_view_grant_alone_cannot_update(self):
        self.grant(Capability.RESIDENT_VIEW, self.first)

        response = self.update_response(self.first, {"given_name": "Changed"})

        self.assertEqual(response.status_code, 403)

    def test_update_grant_alone_cannot_update(self):
        self.grant(Capability.RESIDENT_UPDATE, self.first)

        response = self.update_response(self.first, {"given_name": "Changed"})

        self.assertEqual(response.status_code, 403)

    def test_matching_grants_allow_update(self):
        self.allow_update(self.first)

        response = self.update_response(self.first, {"given_name": "Changed"})

        self.assertEqual(response.status_code, 200)

        self.first.refresh_from_db()
        self.assertEqual(self.first.given_name, "Changed")
        self.assertEqual(self.first.revisions.count(), 1)
        self.assertEqual(
            self.first.revisions.get().changed_by_id,
            self.user.pk,
        )

    def test_unrelated_record_cannot_be_updated(self):
        self.allow_update(self.first)

        response = self.update_response(self.second, {"given_name": "Changed"})

        self.assertEqual(response.status_code, 404)

        self.second.refresh_from_db()
        self.assertEqual(self.second.given_name, "Second")

    def test_mismatched_view_and_update_scopes_denied(self):
        self.grant(Capability.RESIDENT_VIEW, self.first)
        self.grant(Capability.RESIDENT_UPDATE, self.second)

        response = self.update_response(self.first, {"given_name": "Changed"})

        self.assertEqual(response.status_code, 403)

    def test_archived_resident_cannot_be_updated(self):
        self.set_role(Role.BARANGAY_ADMIN)

        Resident.objects.filter(pk=self.first.pk).update(is_archived=True)

        response = self.update_response(self.first, {"given_name": "Changed"})

        self.assertEqual(response.status_code, 403)

    def test_update_rejects_unsupported_fields(self):
        self.set_role(Role.BARANGAY_ADMIN)

        for field, value in (
            ("birth_date", "2000-06-15"),
            ("values", {}),
            ("is_archived", True),
            ("verification_status", "VERIFIED"),
            ("contact_number", ""),
            ("form_definition", str(self.first.form_definition_id)),
        ):
            with self.subTest(field=field):
                response = self.update_response(self.first, {field: value})
                self.assertEqual(response.status_code, 400)

        self.first.refresh_from_db()
        self.assertEqual(
            self.first.values,
            {"private_value": "synthetic confidential value"},
        )
        self.assertEqual(self.first.revisions.count(), 0)

    def test_update_preserves_confidential_values(self):
        self.set_role(Role.BARANGAY_ADMIN)

        response = self.update_response(self.first, {"middle_name": "Changed"})

        self.assertEqual(response.status_code, 200)

        self.first.refresh_from_db()

        self.assertEqual(self.first.contact_number, "00000000000")
        self.assertEqual(
            self.first.values,
            {"private_value": "synthetic confidential value"},
        )

        self.assertNotIn("values", response.data)
        self.assertNotIn("contact_number", response.data)
        self.assertNotIn("birth_date", response.data)

    def test_revoked_update_grant_denies_next_request(self):
        self.grant(Capability.RESIDENT_VIEW, self.first)
        grant = self.grant(Capability.RESIDENT_UPDATE, self.first)

        grant.delete()

        response = self.update_response(self.first, {"given_name": "Changed"})

        self.assertEqual(response.status_code, 403)

    def test_deactivated_account_cannot_register(self):
        self.grant(Capability.RESIDENT_CREATE)

        get_user_model().objects.filter(pk=self.user.pk).update(is_active=False)

        self.assertEqual(self.create_response().status_code, 403)

    def test_registration_revision_failure_rolls_back(self):
        self.set_role(Role.BARANGAY_ADMIN)

        with patch(
            "profiling.resident_records.ResidentRevision.objects.create",
            side_effect=RuntimeError("Synthetic revision failure"),
        ):
            with self.assertRaises(RuntimeError):
                self.create_response()

        self.assertEqual(Resident.objects.count(), 2)
        self.assertEqual(ResidentRevision.objects.count(), 0)

    def test_update_response_failure_rolls_back(self):
        self.set_role(Role.BARANGAY_ADMIN)

        with patch.object(
            AuthorizedResidentWriteViewSet,
            "directory_response",
            side_effect=RuntimeError("Synthetic response failure"),
        ):
            with self.assertRaises(RuntimeError):
                self.update_response(self.first, {"given_name": "Changed"})

        self.first.refresh_from_db()
        self.assertEqual(self.first.given_name, "First")
        self.assertEqual(self.first.revisions.count(), 0)

    def test_delete_is_not_supported(self):
        self.set_role(Role.BARANGAY_ADMIN)

        request = self.factory.delete(f"/synthetic/residents/{self.first.pk}/")

        force_authenticate(request, user=self.user)

        view = AuthorizedResidentWriteViewSet.as_view(
            {"get": "retrieve", "patch": "partial_update"}
        )

        response = view(request, pk=self.first.pk)

        self.assertEqual(response.status_code, 405)
        self.assertTrue(Resident.objects.filter(pk=self.first.pk).exists())
