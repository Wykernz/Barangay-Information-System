"""Controlled data migration staging, human review, and transactional promotion."""

import hashlib
import json
from datetime import date

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from audit.services import record_event
from profiling.resident_records import save_resident_profile
from profiling.services import find_resident_duplicate_candidates

from .models import DataQualityIssue, ImportBatch, StagingRecord

MAX_BATCH_ROWS = 500
VALID_SEX_CHOICES = ("Female", "Male", "Not recorded")
VALID_CIVIL_STATUS_CHOICES = (
    "Not recorded",
    "Single",
    "Married",
    "Widowed",
    "Separated",
    "Other",
)
VALID_CLASSIFICATION_CHOICES = ("RESIDENT", "NON_RESIDENT")
REVIEW_DECISIONS = ("APPROVED_NEW", "SKIPPED_DUPLICATE", "REJECTED")


class MigrationConflictError(Exception):
    """Raised when a migration state transition conflicts with current batch state."""


def _clean_text(value: object, *, field: str, max_length: int, errors: list[dict]) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        errors.append(
            {"rule_code": f"INVALID_{field.upper()}", "message": f"{field} must be text."}
        )
        return ""
    if "\x00" in value:
        errors.append(
            {"rule_code": f"INVALID_{field.upper()}", "message": f"{field} has invalid characters."}
        )
        return ""
    cleaned = value.strip()
    if len(cleaned) > max_length:
        errors.append(
            {
                "rule_code": f"{field.upper()}_TOO_LONG",
                "message": f"{field} exceeds {max_length} characters.",
            }
        )
        return ""
    return cleaned


def _validate_resident_row(raw_row: object, today: date) -> tuple[dict, list[dict]]:
    errors: list[dict] = []
    if not isinstance(raw_row, dict):
        return {}, [{"rule_code": "ROW_NOT_OBJECT", "message": "Each row must be a JSON object."}]

    given_name = _clean_text(
        raw_row.get("given_name"), field="given_name", max_length=150, errors=errors
    )
    if not given_name:
        errors.append({"rule_code": "MISSING_GIVEN_NAME", "message": "given_name is required."})

    family_name = _clean_text(
        raw_row.get("family_name"), field="family_name", max_length=150, errors=errors
    )
    if not family_name:
        errors.append({"rule_code": "MISSING_FAMILY_NAME", "message": "family_name is required."})

    raw_birth = raw_row.get("birth_date")
    birth_date_iso: str | None = None
    if not isinstance(raw_birth, str) or not raw_birth.strip():
        errors.append({"rule_code": "MISSING_BIRTH_DATE", "message": "birth_date is required."})
    else:
        try:
            parsed = date.fromisoformat(raw_birth.strip())
            if parsed > today:
                errors.append(
                    {
                        "rule_code": "FUTURE_BIRTH_DATE",
                        "message": "birth_date cannot be in the future.",
                    }
                )
            else:
                birth_date_iso = parsed.isoformat()
        except ValueError:
            errors.append(
                {
                    "rule_code": "INVALID_BIRTH_DATE",
                    "message": "birth_date must be ISO format YYYY-MM-DD.",
                }
            )

    middle_name = _clean_text(
        raw_row.get("middle_name"), field="middle_name", max_length=150, errors=errors
    )
    suffix = _clean_text(raw_row.get("suffix"), field="suffix", max_length=50, errors=errors)
    nationality = _clean_text(
        raw_row.get("nationality"), field="nationality", max_length=100, errors=errors
    )
    place_of_birth = _clean_text(
        raw_row.get("place_of_birth"), field="place_of_birth", max_length=150, errors=errors
    )
    contact_number = _clean_text(
        raw_row.get("contact_number"), field="contact_number", max_length=50, errors=errors
    )
    email = _clean_text(raw_row.get("email"), field="email", max_length=254, errors=errors)

    sex = (
        _clean_text(raw_row.get("sex"), field="sex", max_length=20, errors=errors) or "Not recorded"
    )
    if sex not in VALID_SEX_CHOICES:
        errors.append(
            {
                "rule_code": "INVALID_SEX",
                "message": f"sex must be one of: {', '.join(VALID_SEX_CHOICES)}.",
            }
        )

    civil_status = (
        _clean_text(raw_row.get("civil_status"), field="civil_status", max_length=30, errors=errors)
        or "Not recorded"
    )
    if civil_status not in VALID_CIVIL_STATUS_CHOICES:
        errors.append(
            {
                "rule_code": "INVALID_CIVIL_STATUS",
                "message": (
                    f"civil_status must be one of: {', '.join(VALID_CIVIL_STATUS_CHOICES)}."
                ),
            }
        )

    raw_class = raw_row.get("residency_classification")
    residency_classification: str | None = None
    if raw_class not in (None, ""):
        cleaned_class = _clean_text(
            raw_class, field="residency_classification", max_length=20, errors=errors
        )
        if cleaned_class in VALID_CLASSIFICATION_CHOICES:
            residency_classification = cleaned_class
        elif cleaned_class:
            errors.append(
                {
                    "rule_code": "INVALID_CLASSIFICATION",
                    "message": "residency_classification must be RESIDENT, NON_RESIDENT, or blank.",
                }
            )

    normalized = {
        "given_name": given_name,
        "middle_name": middle_name,
        "family_name": family_name,
        "suffix": suffix,
        "birth_date": birth_date_iso,
        "sex": sex,
        "civil_status": civil_status,
        "nationality": nationality,
        "place_of_birth": place_of_birth,
        "contact_number": contact_number,
        "email": email,
        "residency_classification": residency_classification,
    }
    return normalized, errors


@transaction.atomic
def stage_resident_batch(
    *,
    actor,
    source_label: str,
    rows: list,
    schema_version: str = "v1",
) -> ImportBatch:
    label = source_label.strip()
    if not label:
        raise ValidationError({"source_label": "Source label is required."})
    if not isinstance(rows, list) or not (1 <= len(rows) <= MAX_BATCH_ROWS):
        raise ValidationError({"rows": f"Provide between 1 and {MAX_BATCH_ROWS} staged rows."})

    serialized = json.dumps(rows, sort_keys=True, separators=(",", ":"), default=str)
    checksum = hashlib.sha256(serialized.encode("utf-8")).hexdigest()
    today = timezone.localdate()

    batch = ImportBatch.objects.create(
        source_label=label,
        target_domain="RESIDENTS",
        source_checksum=checksum,
        schema_version=schema_version.strip() or "v1",
        status="STAGED",
        total_rows=len(rows),
        created_by=actor,
    )

    seen_keys: set[str] = set()
    valid_count = 0
    invalid_count = 0

    for row_number, raw_row in enumerate(rows, start=1):
        raw_key = raw_row.get("source_row_key") if isinstance(raw_row, dict) else None
        if isinstance(raw_key, str) and raw_key.strip():
            source_row_key = raw_key.strip()[:120]
        else:
            source_row_key = f"row-{row_number}"
        if source_row_key in seen_keys:
            raise ValidationError(
                {"rows": f"Duplicate source_row_key '{source_row_key}' in batch."}
            )
        seen_keys.add(source_row_key)

        normalized, errors = _validate_resident_row(raw_row, today)
        validation_status = "INVALID" if errors else "VALID"
        duplicate_candidates: list[dict] = []

        if validation_status == "VALID":
            valid_count += 1
            parsed_birth = date.fromisoformat(normalized["birth_date"])
            matches, _ = find_resident_duplicate_candidates(
                given_name=normalized["given_name"],
                family_name=normalized["family_name"],
                birth_date=parsed_birth,
                limit=10,
            )
            duplicate_candidates = [
                {
                    "id": str(item.pk),
                    "reference": item.reference,
                    "given_name": item.given_name,
                    "family_name": item.family_name,
                    "birth_date": item.birth_date.isoformat() if item.birth_date else None,
                }
                for item in matches
            ]
        else:
            invalid_count += 1

        record = StagingRecord.objects.create(
            batch=batch,
            row_number=row_number,
            source_row_key=source_row_key,
            raw_payload=raw_row if isinstance(raw_row, dict) else {"value": str(raw_row)},
            normalized_payload=normalized,
            validation_status=validation_status,
            validation_errors=errors,
            duplicate_candidates=duplicate_candidates,
            reconciliation_status="PENDING",
            created_by=actor,
        )

        for error in errors:
            DataQualityIssue.objects.create(
                staging_record=record,
                rule_code=error["rule_code"][:64],
                severity="ERROR",
                message=error["message"][:300],
                status="OPEN",
                created_by=actor,
            )
        if duplicate_candidates:
            DataQualityIssue.objects.create(
                staging_record=record,
                rule_code="DUPLICATE_CANDIDATE",
                severity="WARNING",
                message=(
                    f"Matched {len(duplicate_candidates)} existing resident candidate(s). "
                    "Manual review required; no automatic merge."
                ),
                status="OPEN",
                created_by=actor,
            )

    batch.valid_rows = valid_count
    batch.invalid_rows = invalid_count
    batch.save(update_fields=("valid_rows", "invalid_rows"))

    record_event(
        action="migration.batch.staged",
        target=batch,
        actor=actor,
        metadata={
            "total_rows": batch.total_rows,
            "valid_rows": valid_count,
            "invalid_rows": invalid_count,
        },
    )
    return batch


@transaction.atomic
def review_staging_record(
    *,
    batch_id,
    record_id,
    decision: str,
    actor,
    note: str = "",
) -> StagingRecord:
    if decision not in REVIEW_DECISIONS:
        raise ValidationError({"decision": f"Choose one of: {', '.join(REVIEW_DECISIONS)}."})

    batch = ImportBatch.objects.select_for_update().get(pk=batch_id)
    if batch.status != "STAGED":
        raise MigrationConflictError("Only staged batches can be reviewed.")

    record = StagingRecord.objects.select_for_update().get(pk=record_id, batch=batch)
    if decision == "APPROVED_NEW" and record.validation_status != "VALID":
        raise MigrationConflictError(
            "Invalid staged rows cannot be approved for canonical promotion."
        )

    now = timezone.now()
    record.reconciliation_status = decision
    record.reviewer = actor
    record.reviewed_at = now
    record.review_note = note.strip()[:1000]
    record.save(update_fields=("reconciliation_status", "reviewer", "reviewed_at", "review_note"))

    issue_status = "RESOLVED" if decision == "APPROVED_NEW" else "DISMISSED"
    record.issues.filter(status="OPEN", severity="WARNING").update(
        status=issue_status,
        reviewer=actor,
        resolved_at=now,
    )

    record_event(
        action="migration.record.reviewed",
        target=record,
        actor=actor,
        metadata={"decision": decision},
    )
    return record


@transaction.atomic
def promote_import_batch(*, batch_id, actor) -> tuple[ImportBatch, int, bool]:
    batch = ImportBatch.objects.select_for_update().get(pk=batch_id)
    if batch.status == "PROMOTED":
        return batch, 0, True
    if batch.status == "REJECTED":
        raise MigrationConflictError("Rejected batches cannot be promoted.")

    records = list(
        StagingRecord.objects.select_for_update().filter(batch=batch).order_by("row_number", "id")
    )
    if any(row.reconciliation_status == "PENDING" for row in records):
        raise MigrationConflictError("All staged records must be reviewed before promotion.")
    if any(
        row.reconciliation_status == "APPROVED_NEW" and row.validation_status != "VALID"
        for row in records
    ):
        raise MigrationConflictError("Invalid records cannot be promoted.")

    promoted_count = 0
    for row in records:
        if row.reconciliation_status != "APPROVED_NEW":
            continue
        payload = dict(row.normalized_payload)
        payload["birth_date"] = date.fromisoformat(payload["birth_date"])
        resident = save_resident_profile(actor=actor, validated_data=payload)
        row.promoted_resident = resident
        row.reconciliation_status = "PROMOTED"
        row.save(update_fields=("promoted_resident", "reconciliation_status"))
        promoted_count += 1

    batch.status = "PROMOTED"
    batch.promoted_rows = promoted_count
    batch.promoted_by = actor
    batch.promoted_at = timezone.now()
    batch.save(update_fields=("status", "promoted_rows", "promoted_by", "promoted_at"))

    record_event(
        action="migration.batch.promoted",
        target=batch,
        actor=actor,
        metadata={"promoted_rows": promoted_count},
    )
    return batch, promoted_count, False
