import pytest
from django.contrib.auth.models import Group, Permission
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from accounts.models import User
from audit.models import AuditEvent
from cases.models import CaseActivity, CaseCategory, ComplaintCase

pytestmark = pytest.mark.django_db


def _make_user(username: str, *, groups=(), codenames=(), is_superuser=False) -> User:
    user = User.objects.create_user(
        username=username,
        password="Synthetic-Password-1234!",
        is_superuser=is_superuser,
        is_staff=is_superuser,
    )
    for group_name in groups:
        group, _ = Group.objects.get_or_create(name=group_name)
        user.groups.add(group)
    if codenames:
        perms = Permission.objects.filter(content_type__app_label="cases", codename__in=codenames)
        user.user_permissions.add(*perms)
    return user


def test_case_access_is_explicit_and_never_implied_by_superuser_or_admin():
    anon = APIClient()
    assert anon.get("/api/v1/cases/").status_code in (401, 403)

    # Even a superuser without explicit Case Officers / Case Administrators group is denied.
    superuser = _make_user("generic_superuser", is_superuser=True)
    su_client = APIClient()
    su_client.force_authenticate(user=superuser)
    assert su_client.get("/api/v1/cases/").status_code == 403
    assert su_client.get("/api/v1/case-categories/").status_code == 403

    health_user = _make_user("health_case_blocked", groups=("Healthcare Administrators",))
    h_client = APIClient()
    h_client.force_authenticate(user=health_user)
    assert h_client.get("/api/v1/cases/").status_code == 403


def test_case_lifecycle_activities_private_attachments_and_audit(tmp_path, settings):
    settings.PRIVATE_MEDIA_ROOT = tmp_path
    officer = _make_user(
        "case_officer_1",
        groups=("Case Officers",),
        codenames=(
            "view_casecategory",
            "add_casecategory",
            "view_complaintcase",
            "add_complaintcase",
            "change_complaintcase",
        ),
    )
    client = APIClient()
    client.force_authenticate(user=officer)

    cat_res = client.post(
        "/api/v1/case-categories/",
        {"name": "Synthetic Neighborhood Dispute", "description": "Configurable category"},
        format="json",
    )
    assert cat_res.status_code == 201, cat_res.data
    cat_id = cat_res.data["id"]

    create_res = client.post(
        "/api/v1/cases/",
        {
            "category": cat_id,
            "title": "Synthetic Noise Complaint",
            "complainant_name": "Confidential Complainant",
            "respondent_name": "Confidential Respondent",
            "summary": "Sensitive incident summary text",
        },
        format="json",
    )
    assert create_res.status_code == 201, create_res.data
    case_id = create_res.data["id"]
    assert create_res.data["reference"].startswith("CAS-")

    # Assign officer
    assign_res = client.post(
        f"/api/v1/cases/{case_id}/assign/",
        {"officer": officer.pk, "note": "Assigned for initial review"},
        format="json",
    )
    assert assign_res.status_code == 200
    assert assign_res.data["status"] == "ASSIGNED"

    # Append-only note
    note_res = client.post(
        f"/api/v1/cases/{case_id}/activities/",
        {"note": "Interviewed complainant."},
        format="json",
    )
    assert note_res.status_code == 201

    # Reject disallowed attachment extension
    bad_file = SimpleUploadedFile("script.exe", b"binary", content_type="application/octet-stream")
    bad_res = client.post(
        f"/api/v1/cases/{case_id}/attachments/",
        {"file": bad_file, "description": "Blocked"},
        format="multipart",
    )
    assert bad_res.status_code == 409

    # Upload valid private evidence and download with private, no-store header
    good_file = SimpleUploadedFile(
        "statement.txt", b"Synthetic evidence body", content_type="text/plain"
    )
    up_res = client.post(
        f"/api/v1/cases/{case_id}/attachments/",
        {"file": good_file, "description": "Written statement"},
        format="multipart",
    )
    assert up_res.status_code == 201, up_res.data
    att_id = up_res.data["id"]

    dl_res = client.get(f"/api/v1/cases/{case_id}/attachments/{att_id}/download/")
    assert dl_res.status_code == 200
    assert dl_res["Cache-Control"] == "private, no-store"
    assert b"".join(dl_res.streaming_content) == b"Synthetic evidence body"

    # Resolve requires disposition note
    assert client.post(f"/api/v1/cases/{case_id}/resolve/", {}, format="json").status_code == 409
    res_ok = client.post(
        f"/api/v1/cases/{case_id}/resolve/",
        {"note": "Resolved by mutual agreement."},
        format="json",
    )
    assert res_ok.status_code == 200
    assert res_ok.data["status"] == "RESOLVED"

    # Close -> terminal
    close_ok = client.post(
        f"/api/v1/cases/{case_id}/close/",
        {"note": "Archived after resolution."},
        format="json",
    )
    assert close_ok.status_code == 200
    assert close_ok.data["status"] == "CLOSED"

    # Closed case rejects further notes and hard delete
    assert (
        client.post(
            f"/api/v1/cases/{case_id}/activities/", {"note": "Late"}, format="json"
        ).status_code
        == 409
    )
    assert client.delete(f"/api/v1/cases/{case_id}/").status_code in (403, 405)
    assert ComplaintCase.objects.filter(pk=case_id).exists()
    assert CaseCategory.objects.filter(pk=cat_id).exists()
    assert CaseActivity.objects.filter(case_id=case_id).count() == 6

    # Audit events omit party names and summary text
    events = list(AuditEvent.objects.filter(target_id=case_id))
    assert any(e.action == "cases.registered" for e in events)
    assert any(e.action == "cases.attachment.downloaded" for e in events)
    for event in events:
        blob = str(event.metadata)
        assert "Confidential Complainant" not in blob
        assert "Sensitive incident summary" not in blob
