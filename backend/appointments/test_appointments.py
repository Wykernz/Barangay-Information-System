from datetime import datetime, time
from zoneinfo import ZoneInfo

import pytest
from django.contrib.auth.models import Group, Permission
from rest_framework.test import APIClient

from accounts.models import User
from appointments.models import (
    Appointment,
    AppointmentService,
    AppointmentStatusHistory,
    ServiceClosure,
    ServiceOperatingHour,
)
from appointments.services import (
    AppointmentWorkflowError,
    reschedule_appointment,
    schedule_appointment,
    transition_appointment,
)
from audit.models import AuditEvent

MANILA = ZoneInfo("Asia/Manila")
pytestmark = pytest.mark.django_db


def _make_user(username: str, *codenames: str) -> User:
    user = User.objects.create_user(username=username, password="Synthetic-Password-1234!")
    if codenames:
        perms = Permission.objects.filter(
            content_type__app_label="appointments", codename__in=codenames
        )
        user.user_permissions.add(*perms)
    return user


def _slot(year: int, month: int, day: int, start_hour: int, end_hour: int):
    return (
        datetime(year, month, day, start_hour, 0, tzinfo=MANILA),
        datetime(year, month, day, end_hour, 0, tzinfo=MANILA),
    )


def test_schedule_respects_capacity_operating_hours_closures_and_audit():
    staff = _make_user(
        "apt_staff",
        "view_appointment",
        "add_appointment",
        "change_appointment",
        "view_appointmentservice",
    )
    service = AppointmentService.objects.create(
        name="Synthetic Clearance Intake",
        duration_minutes=60,
        capacity_per_slot=1,
        created_by=staff,
    )
    ServiceOperatingHour.objects.create(
        service=service,
        day_of_week=0,  # Monday 2026-12-28
        opens_at=time(9, 0),
        closes_at=time(12, 0),
        created_by=staff,
    )
    ServiceClosure.objects.create(
        service=None,
        closed_on=datetime(2026, 12, 29, tzinfo=MANILA).date(),
        reason="Synthetic holiday",
        created_by=staff,
    )

    # Outside configured operating hours -> rejected
    early_start, early_end = _slot(2026, 12, 28, 8, 9)
    with pytest.raises(AppointmentWorkflowError, match="operating hours"):
        schedule_appointment(
            actor=staff,
            service=service,
            visitor_name="Synthetic Visitor",
            scheduled_start=early_start,
            scheduled_end=early_end,
        )

    # Office-wide closure date -> rejected
    closed_start, closed_end = _slot(2026, 12, 29, 9, 10)
    with pytest.raises(AppointmentWorkflowError, match="closed"):
        schedule_appointment(
            actor=staff,
            service=service,
            visitor_name="Synthetic Visitor",
            scheduled_start=closed_start,
            scheduled_end=closed_end,
        )

    # Valid booking inside Monday window
    s1, e1 = _slot(2026, 12, 28, 9, 10)
    first = schedule_appointment(
        actor=staff,
        service=service,
        visitor_name="Private Visitor Name",
        purpose="Private sensitive purpose",
        scheduled_start=s1,
        scheduled_end=e1,
    )
    assert first.reference.startswith("APT-")
    assert first.status == "SCHEDULED"

    # Overlapping booking exceeds capacity -> rejected
    with pytest.raises(AppointmentWorkflowError, match="capacity"):
        schedule_appointment(
            actor=staff,
            service=service,
            visitor_name="Second Visitor",
            scheduled_start=s1,
            scheduled_end=e1,
        )

    # Adjacent non-overlapping slot succeeds
    s2, e2 = _slot(2026, 12, 28, 10, 11)
    second = schedule_appointment(
        actor=staff,
        service=service,
        visitor_name="Adjacent Visitor",
        scheduled_start=s2,
        scheduled_end=e2,
    )
    assert second.reference != first.reference

    # Audit event excludes personal name and purpose
    event = AuditEvent.objects.get(action="appointments.scheduled", target_id=first.pk)
    assert "Private Visitor Name" not in str(event.metadata)
    assert "Private sensitive purpose" not in str(event.metadata)


def test_status_transitions_reschedule_and_history_are_enforced():
    staff = _make_user("apt_officer")
    service = AppointmentService.objects.create(
        name="Synthetic Consultation",
        duration_minutes=60,
        capacity_per_slot=1,
        created_by=staff,
    )
    s1, e1 = _slot(2026, 12, 30, 9, 10)
    apt = schedule_appointment(
        actor=staff,
        service=service,
        visitor_name="Synthetic Subject",
        scheduled_start=s1,
        scheduled_end=e1,
    )

    with pytest.raises(AppointmentWorkflowError, match="reason is required"):
        transition_appointment(actor=staff, appointment=apt, new_status="CANCELLED", reason="")

    s2, e2 = _slot(2026, 12, 30, 11, 12)
    apt = reschedule_appointment(
        actor=staff,
        appointment=apt,
        scheduled_start=s2,
        scheduled_end=e2,
        reason="Staff adjustment",
    )
    assert apt.scheduled_start == s2

    apt = transition_appointment(actor=staff, appointment=apt, new_status="APPROVED")
    apt = transition_appointment(actor=staff, appointment=apt, new_status="COMPLETED")
    assert apt.status == "COMPLETED"

    with pytest.raises(AppointmentWorkflowError, match="Cannot transition"):
        transition_appointment(
            actor=staff, appointment=apt, new_status="CANCELLED", reason="Too late"
        )

    history = list(AppointmentStatusHistory.objects.filter(appointment=apt))
    assert len(history) == 4
    assert history[1].previous_start == s1
    assert history[1].new_start == s2


def test_api_enforces_staff_permissions_health_isolation_and_no_delete():
    anon = APIClient()
    assert anon.get("/api/v1/appointments/").status_code in (401, 403)

    health_user = _make_user("health_only_apt")
    group, _ = Group.objects.get_or_create(name="Healthcare Administrators")
    health_user.groups.add(group)
    health_client = APIClient()
    health_client.force_authenticate(user=health_user)
    assert health_client.get("/api/v1/appointments/").status_code == 403

    staff = _make_user(
        "apt_api_staff",
        "view_appointment",
        "add_appointment",
        "change_appointment",
        "view_appointmentservice",
        "add_appointmentservice",
    )
    client = APIClient()
    client.force_authenticate(user=staff)

    service_res = client.post(
        "/api/v1/appointment-services/",
        {"name": "API Synthetic Service", "duration_minutes": 30, "capacity_per_slot": 1},
        format="json",
    )
    assert service_res.status_code == 201, service_res.data
    service_id = service_res.data["id"]

    s1, e1 = _slot(2026, 12, 31, 9, 10)
    create_res = client.post(
        "/api/v1/appointments/",
        {
            "service": service_id,
            "visitor_name": "API Visitor",
            "scheduled_start": s1.isoformat(),
            "scheduled_end": e1.isoformat(),
        },
        format="json",
    )
    assert create_res.status_code == 201, create_res.data
    apt_id = create_res.data["id"]

    # Conflict returns 409
    dup_res = client.post(
        "/api/v1/appointments/",
        {
            "service": service_id,
            "visitor_name": "Second API Visitor",
            "scheduled_start": s1.isoformat(),
            "scheduled_end": e1.isoformat(),
        },
        format="json",
    )
    assert dup_res.status_code == 409

    # Approve via API & check history
    approve_res = client.post(f"/api/v1/appointments/{apt_id}/approve/", {}, format="json")
    assert approve_res.status_code == 200
    hist_res = client.get(f"/api/v1/appointments/{apt_id}/history/")
    assert hist_res.status_code == 200
    assert len(hist_res.data) == 2

    # Hard delete disabled (denied by StrictModelPermissions and http_method_names)
    assert client.delete(f"/api/v1/appointments/{apt_id}/").status_code in (403, 405)
    assert Appointment.objects.filter(pk=apt_id).exists()
