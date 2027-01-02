import pytest
from django.contrib.auth.models import Group
from django.utils import timezone
from rest_framework.test import APIClient

from assistance.models import AssistanceProgram, ProgramEnrollment
from audit.models import AuditEvent
from households.models import Household

pytestmark = pytest.mark.django_db

PROGRAMS_URL = "/api/v1/assistance-programs/"
ENROLLMENTS_URL = "/api/v1/assistance-enrollments/"


@pytest.fixture
def admin_user(django_user_model):
    return django_user_model.objects.create_superuser(
        username="synthetic-assistance-admin",
        password="LongSyntheticTestPassword123",
    )


@pytest.fixture
def client(admin_user):
    api_client = APIClient()
    api_client.force_authenticate(user=admin_user)
    return api_client


@pytest.fixture
def household(admin_user):
    return Household.objects.create(label="Synthetic Assistance HH", created_by=admin_user)


def test_configure_program_enroll_prevent_duplicate_and_transition(client, household):
    program = client.post(
        PROGRAMS_URL,
        {
            "code": "SYNTH-PROG-1",
            "name": "Synthetic Community Grant",
            "sponsoring_agency": "Synthetic Office",
            "description": "Synthetic test program with no hardcoded rules.",
        },
        format="json",
    )
    assert program.status_code == 201, program.data
    program_id = program.data["id"]

    today = timezone.localdate().isoformat()
    enrolled = client.post(
        ENROLLMENTS_URL,
        {
            "program": program_id,
            "household": str(household.pk),
            "effective_from": today,
            "external_beneficiary_id": "EXT-SYNTH-001",
            "verification_source": "Synthetic Roster",
            "notes": "Confidential synthetic note.",
        },
        format="json",
    )
    assert enrolled.status_code == 201, enrolled.data
    enrollment_id = enrolled.data["id"]
    assert enrolled.data["status"] == "PENDING_VERIFICATION"
    assert enrolled.data["reference"].startswith("AST-")

    # Duplicate open enrollment returns 409.
    dup = client.post(
        ENROLLMENTS_URL,
        {"program": program_id, "household": str(household.pk), "effective_from": today},
        format="json",
    )
    assert dup.status_code == 409

    # Activate -> Suspend (reason required) -> Exit (terminal).
    activated = client.post(
        f"{ENROLLMENTS_URL}{enrollment_id}/transition/",
        {"new_status": "ACTIVE", "reason": "Verified against synthetic roster."},
        format="json",
    )
    assert activated.status_code == 200
    assert activated.data["status"] == "ACTIVE"

    missing_reason = client.post(
        f"{ENROLLMENTS_URL}{enrollment_id}/transition/",
        {"new_status": "SUSPENDED", "reason": ""},
        format="json",
    )
    assert missing_reason.status_code == 400

    suspended = client.post(
        f"{ENROLLMENTS_URL}{enrollment_id}/transition/",
        {"new_status": "SUSPENDED", "reason": "Pending synthetic review."},
        format="json",
    )
    assert suspended.status_code == 200

    exited = client.post(
        f"{ENROLLMENTS_URL}{enrollment_id}/transition/",
        {"new_status": "EXITED", "reason": "Completed synthetic cycle."},
        format="json",
    )
    assert exited.status_code == 200
    assert exited.data["status"] == "EXITED"
    assert exited.data["effective_to"] == today

    # Terminal state cannot transition further.
    assert (
        client.post(
            f"{ENROLLMENTS_URL}{enrollment_id}/transition/",
            {"new_status": "ACTIVE", "reason": "Invalid reopen."},
            format="json",
        ).status_code
        == 409
    )

    # Append-only history preserved (initial + 3 transitions).
    history = client.get(f"{ENROLLMENTS_URL}{enrollment_id}/history/")
    assert history.status_code == 200
    assert len(history.data) == 4

    # Audit omits notes and external beneficiary ID.
    audit = AuditEvent.objects.get(action="assistance.enrollment.created", target_id=enrollment_id)
    assert "Confidential synthetic" not in str(audit.metadata)
    assert "EXT-SYNTH-001" not in str(audit.metadata)

    # Hard delete blocked.
    assert client.delete(f"{ENROLLMENTS_URL}{enrollment_id}/").status_code == 405
    assert client.delete(f"{PROGRAMS_URL}{program_id}/").status_code == 405
    assert AssistanceProgram.objects.filter(pk=program_id).exists()
    assert ProgramEnrollment.objects.filter(pk=enrollment_id).exists()


def test_assistance_permissions_and_health_isolation(django_user_model):
    assert APIClient().get(PROGRAMS_URL).status_code == 403
    assert APIClient().get(ENROLLMENTS_URL).status_code == 403

    health_user = django_user_model.objects.create_user(username="synthetic-assist-health")
    group, _ = Group.objects.get_or_create(name="Healthcare Administrators")
    health_user.groups.add(group)
    health_client = APIClient()
    health_client.force_authenticate(user=health_user)
    assert health_client.get(PROGRAMS_URL).status_code == 403
    assert health_client.get(ENROLLMENTS_URL).status_code == 403
