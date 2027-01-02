from django.contrib.auth.models import Permission
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User
from households.models import (
    Family,
    Household,
    HouseholdMembership,
    HouseholdOccupancy,
    HousingUnit,
)
from profiling.models import FormDefinition, Resident


class OverviewTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_superuser(
            username="synthetic-overview-admin", password="LongSyntheticTestPassword123"
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def test_counts_active_families_without_inventing_program_totals(self):
        definition = FormDefinition.objects.create(
            module="residents", name="Synthetic profile", version=1, created_by=self.user
        )
        Resident.objects.create(
            form_definition=definition,
            given_name="Synthetic",
            family_name="Resident",
            residency_classification="RESIDENT",
            verification_status="VERIFIED",
            sex="Female",
            birth_date=timezone.localdate().replace(year=timezone.localdate().year - 20),
            created_by=self.user,
        )
        Resident.objects.create(
            form_definition=definition,
            given_name="Archived",
            family_name="Sample",
            is_archived=True,
            created_by=self.user,
        )
        household = Household.objects.create(
            label="Synthetic household",
            water_source="LEVEL_III",
            sanitation_type="FLUSH_SEPTIC",
            created_by=self.user,
        )
        Family.objects.create(household=household, label="Synthetic active", created_by=self.user)
        Family.objects.create(
            household=household, label="Synthetic inactive", is_active=False, created_by=self.user
        )
        inactive_household = Household.objects.create(
            label="Synthetic inactive household", is_active=False, created_by=self.user
        )
        Family.objects.create(
            household=inactive_household, label="Synthetic other", created_by=self.user
        )
        unit = HousingUnit.objects.create(label="Synthetic unit", created_by=self.user)
        HouseholdOccupancy.objects.create(
            household=household,
            housing_unit=unit,
            valid_from=timezone.localdate(),
            created_by=self.user,
        )
        HouseholdMembership.objects.create(
            household=household,
            resident=Resident.objects.get(given_name="Synthetic"),
            valid_from=timezone.localdate(),
            created_by=self.user,
        )

        response = self.client.get("/api/v1/overview/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["registered_persons"], 1)
        self.assertEqual(response.data["verified_residents"], 1)
        self.assertEqual(response.data["active_households"], 1)
        self.assertEqual(response.data["registered_families"], 1)
        self.assertEqual(response.data["housing_units"], 1)
        self.assertEqual(response.data["occupied_units"], 1)
        self.assertEqual(response.data["age_groups"]["Young Adults (18-24)"], 1)
        self.assertEqual(response.data["household_sizes"]["1"], 1)
        self.assertEqual(response.data["water_sources"]["Level III"], 1)
        self.assertEqual(response.data["sanitation"]["Flush-type toilet with septic tank"], 1)
        self.assertEqual(response.data["data_quality"]["Residents missing birthdate"], 0)
        self.assertEqual(
            response.data["data_quality"]["Housing units without current occupancy"], 0
        )
        self.assertNotIn("families", response.data)
        self.assertNotIn("four_ps", response.data)

    def test_family_count_requires_family_view_permission(self):
        user = User.objects.create_user(
            username="synthetic-overview-limited", password="LongSyntheticTestPassword123"
        )
        user.user_permissions.add(
            *Permission.objects.filter(
                codename__in=("view_resident", "view_household", "view_housingunit")
            )
        )
        household = Household.objects.create(label="Synthetic household", created_by=self.user)
        Family.objects.create(household=household, label="Synthetic family", created_by=self.user)
        self.client.force_authenticate(user=user)
        response = self.client.get("/api/v1/overview/")
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.data["registered_families"])

    def test_non_registry_account_cannot_read_summary(self):
        user = User.objects.create_user(
            username="synthetic-no-registry", password="LongSyntheticTestPassword123"
        )
        self.client.force_authenticate(user=user)
        self.assertEqual(self.client.get("/api/v1/overview/").status_code, 403)

    def test_overview_gates_appointments_and_explicit_case_summaries(self):
        from django.contrib.auth.models import Group

        from appointments.models import Appointment, AppointmentService
        from cases.models import CaseCategory, ComplaintCase

        service = AppointmentService.objects.create(
            name="Synthetic Clearance",
            duration_minutes=15,
            capacity_per_slot=1,
            created_by=self.user,
        )
        start = timezone.now()
        Appointment.objects.create(
            service=service,
            visitor_name="Synthetic Visitor",
            scheduled_start=start,
            scheduled_end=start + timezone.timedelta(minutes=15),
            status="SCHEDULED",
            created_by=self.user,
        )
        category = CaseCategory.objects.create(name="Synthetic Dispute", created_by=self.user)
        ComplaintCase.objects.create(
            category=category,
            summary="Confidential synthetic summary",
            complainant_name="Private Complainant",
            status="REGISTERED",
            created_by=self.user,
        )

        # Superuser without explicit case group MUST still receive cases_summary=None.
        superuser_resp = self.client.get("/api/v1/overview/")
        self.assertEqual(superuser_resp.status_code, 200)
        self.assertEqual(superuser_resp.data["appointments_summary"]["total"], 1)
        self.assertEqual(superuser_resp.data["appointments_summary"]["scheduled"], 1)
        self.assertIsNone(superuser_resp.data["cases_summary"])

        # User with explicit Case Officers group receives aggregate case counts only.
        case_group, _ = Group.objects.get_or_create(name="Case Officers")
        self.user.groups.add(case_group)
        case_resp = self.client.get("/api/v1/overview/")
        self.assertEqual(case_resp.status_code, 200)
        self.assertEqual(case_resp.data["cases_summary"]["total"], 1)
        self.assertEqual(case_resp.data["cases_summary"]["open"], 1)
        self.assertNotIn("Private Complainant", str(case_resp.data))

    def test_summary_export_audits_and_respects_permissions(self):
        from audit.models import AuditEvent

        # Anonymous denied.
        anon = APIClient()
        self.assertEqual(anon.post("/api/v1/reports/summary-export/").status_code, 403)
        self.assertFalse(AuditEvent.objects.filter(action="reports.summary_export").exists())

        # GET rejected.
        self.assertEqual(self.client.get("/api/v1/reports/summary-export/").status_code, 405)

        # Authorized POST returns private, no-store CSV and writes payload-free audit event.
        response = self.client.post("/api/v1/reports/summary-export/")
        self.assertEqual(response.status_code, 200)
        self.assertIn("text/csv", response["Content-Type"])
        self.assertIn("no-store", response["Cache-Control"])
        self.assertIn("private", response["Cache-Control"])
        body = response.content.decode("utf-8")
        self.assertIn("Metric,Count", body)
        self.assertIn("Registered persons", body)
        self.assertIn("Complaints & cases (total),Unavailable", body)

        event = AuditEvent.objects.get(action="reports.summary_export")
        self.assertEqual(event.actor_id, self.user.pk)
        self.assertEqual(event.metadata["format"], "csv")
        self.assertNotIn("cases", event.metadata["included_sections"])
