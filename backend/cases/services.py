import os

from django.db import transaction

from audit.services import record_event

from .models import (
    ALLOWED_ATTACHMENT_EXTENSIONS,
    MAX_ATTACHMENT_BYTES,
    CaseActivity,
    CaseAttachment,
    CaseCategory,
    ComplaintCase,
)

ALLOWED_CASE_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "REGISTERED": ("ASSIGNED", "IN_REVIEW", "RESOLVED", "WITHDRAWN", "REFERRED", "CLOSED"),
    "ASSIGNED": ("IN_REVIEW", "RESOLVED", "WITHDRAWN", "REFERRED", "CLOSED"),
    "IN_REVIEW": ("RESOLVED", "WITHDRAWN", "REFERRED", "CLOSED"),
    "RESOLVED": ("CLOSED",),
    "WITHDRAWN": ("CLOSED",),
    "REFERRED": ("CLOSED",),
    "CLOSED": (),
}

DISPOSITION_REQUIRED_STATUSES = frozenset(("RESOLVED", "WITHDRAWN", "REFERRED", "CLOSED"))


class CaseWorkflowError(ValueError):
    """Invalid transition, inactive category, or attachment validation failure."""


@transaction.atomic
def register_case(
    *,
    actor,
    category: CaseCategory,
    title: str,
    summary: str,
    incident_date=None,
    incident_location: str = "",
    complainant_resident=None,
    complainant_name: str = "",
    respondent_resident=None,
    respondent_name: str = "",
) -> ComplaintCase:
    if not category.is_active:
        raise CaseWorkflowError("Selected case category is inactive.")
    cleaned_complainant = complainant_name.strip()
    if complainant_resident is None and not cleaned_complainant:
        raise CaseWorkflowError("Select a complainant resident or enter a complainant name.")
    case = ComplaintCase.objects.create(
        category=category,
        title=title.strip(),
        incident_date=incident_date,
        incident_location=incident_location.strip(),
        summary=summary.strip(),
        complainant_resident=complainant_resident,
        complainant_name=cleaned_complainant,
        respondent_resident=respondent_resident,
        respondent_name=respondent_name.strip(),
        status="REGISTERED",
        created_by=actor,
    )
    CaseActivity.objects.create(
        case=case,
        activity_type="REGISTERED",
        previous_status="",
        new_status="REGISTERED",
        note="Case registered.",
        actor=actor,
    )
    record_event(
        action="cases.registered",
        target=case,
        actor=actor,
        metadata={"category_id": str(category.pk), "status": "REGISTERED"},
    )
    return case


@transaction.atomic
def assign_case(*, actor, case: ComplaintCase, officer, note: str = "") -> ComplaintCase:
    locked = ComplaintCase.objects.select_for_update().get(pk=case.pk)
    if locked.status == "CLOSED":
        raise CaseWorkflowError("Closed cases cannot be reassigned.")
    if not officer.is_active:
        raise CaseWorkflowError("Cannot assign a case to an inactive account.")
    previous_status = locked.status
    new_status = "ASSIGNED" if locked.status == "REGISTERED" else locked.status
    locked.assigned_officer = officer
    locked.status = new_status
    locked.save(update_fields=("assigned_officer", "status", "updated_at"))
    CaseActivity.objects.create(
        case=locked,
        activity_type="ASSIGNED",
        previous_status=previous_status,
        new_status=new_status,
        note=note.strip() or f"Assigned to officer account #{officer.pk}.",
        actor=actor,
    )
    record_event(
        action="cases.assigned",
        target=locked,
        actor=actor,
        metadata={"officer_id": str(officer.pk), "status": new_status},
    )
    return locked


@transaction.atomic
def add_case_activity(*, actor, case: ComplaintCase, note: str) -> CaseActivity:
    cleaned = note.strip()
    if not cleaned:
        raise CaseWorkflowError("Activity note cannot be blank.")
    locked = ComplaintCase.objects.select_for_update().get(pk=case.pk)
    if locked.status == "CLOSED":
        raise CaseWorkflowError("Cannot add notes to a closed case.")
    entry = CaseActivity.objects.create(
        case=locked,
        activity_type="NOTE",
        previous_status=locked.status,
        new_status=locked.status,
        note=cleaned,
        actor=actor,
    )
    record_event(
        action="cases.activity.added",
        target=locked,
        actor=actor,
        metadata={"activity_id": str(entry.pk)},
    )
    return entry


@transaction.atomic
def transition_case(
    *, actor, case: ComplaintCase, new_status: str, note: str = ""
) -> ComplaintCase:
    cleaned_note = note.strip()
    if new_status in DISPOSITION_REQUIRED_STATUSES and not cleaned_note:
        raise CaseWorkflowError(
            f"A disposition note is required to mark a case as {new_status.lower()}."
        )
    locked = ComplaintCase.objects.select_for_update().get(pk=case.pk)
    allowed = ALLOWED_CASE_TRANSITIONS.get(locked.status, ())
    if new_status not in allowed:
        raise CaseWorkflowError(f"Cannot transition case from {locked.status} to {new_status}.")
    previous_status = locked.status
    locked.status = new_status
    if cleaned_note and new_status in DISPOSITION_REQUIRED_STATUSES:
        locked.disposition_note = cleaned_note
    locked.save(update_fields=("status", "disposition_note", "updated_at"))
    CaseActivity.objects.create(
        case=locked,
        activity_type="STATUS_CHANGE",
        previous_status=previous_status,
        new_status=new_status,
        note=cleaned_note,
        actor=actor,
    )
    record_event(
        action=f"cases.{new_status.lower()}",
        target=locked,
        actor=actor,
        metadata={"previous_status": previous_status, "new_status": new_status},
    )
    return locked


@transaction.atomic
def add_case_attachment(
    *, actor, case: ComplaintCase, uploaded_file, description: str = ""
) -> CaseAttachment:
    locked = ComplaintCase.objects.select_for_update().get(pk=case.pk)
    if locked.status == "CLOSED":
        raise CaseWorkflowError("Cannot attach evidence to a closed case.")
    original_name = os.path.basename(getattr(uploaded_file, "name", "") or "").strip()
    if not original_name:
        raise CaseWorkflowError("Uploaded file must have a valid filename.")
    ext = os.path.splitext(original_name)[1].lower()
    if ext not in ALLOWED_ATTACHMENT_EXTENSIONS:
        raise CaseWorkflowError(
            "Unsupported file type. Allowed extensions: .pdf, .png, .jpg, .jpeg, .txt."
        )
    size = getattr(uploaded_file, "size", 0) or 0
    if size < 1 or size > MAX_ATTACHMENT_BYTES:
        raise CaseWorkflowError("Evidence attachment must be between 1 byte and 10 MiB.")

    attachment = CaseAttachment.objects.create(
        case=locked,
        file=uploaded_file,
        original_filename=original_name[:255],
        content_type=(getattr(uploaded_file, "content_type", "") or "")[:120],
        size_bytes=size,
        description=description.strip(),
        created_by=actor,
    )
    CaseActivity.objects.create(
        case=locked,
        activity_type="ATTACHMENT_ADDED",
        previous_status=locked.status,
        new_status=locked.status,
        note=f"Evidence attachment uploaded ({attachment.pk}).",
        actor=actor,
    )
    record_event(
        action="cases.attachment.uploaded",
        target=locked,
        actor=actor,
        metadata={"attachment_id": str(attachment.pk), "size_bytes": size},
    )
    return attachment
