"""Transactional dated household survey observations and verification."""

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from audit.services import record_event
from profiling.models import FormDefinition
from profiling.services import ProfileValidationError, validate_profile_values

from .models import HouseholdSurveyObservation

ALLOWED_VERIFICATION_TARGETS = ("VERIFIED", "NEEDS_REVIEW")


@transaction.atomic
def record_survey_observation(*, actor, validated_data: dict) -> HouseholdSurveyObservation:
    observed_on = validated_data["observed_on"]
    if observed_on > timezone.localdate():
        raise ValidationError({"observed_on": "Observation date cannot be in the future."})

    household = validated_data["household"]
    if not household.is_active:
        raise ValidationError(
            {"household": "Cannot record observations for an inactive household."}
        )

    housing_unit = validated_data.get("housing_unit")
    if housing_unit is not None and not housing_unit.is_active:
        raise ValidationError(
            {"housing_unit": "Cannot link observations to an inactive housing unit."}
        )

    form_definition = validated_data.get("form_definition")
    responses = validated_data.get("responses") or {}
    if form_definition is None:
        if responses:
            raise ValidationError(
                {"responses": "Select an active survey form definition to store custom responses."}
            )
    else:
        if (
            form_definition.module != FormDefinition.Module.SURVEYS
            or form_definition.status != FormDefinition.Status.ACTIVE
        ):
            raise ValidationError(
                {"form_definition": "Select an active form definition for the surveys module."}
            )
        try:
            responses = validate_profile_values(form_definition.fields.all(), responses)
        except ProfileValidationError as exc:
            raise ValidationError({"responses": exc.errors}) from exc

    observation = HouseholdSurveyObservation.objects.create(
        household=household,
        housing_unit=housing_unit,
        form_definition=form_definition,
        observed_on=observed_on,
        source_method=validated_data.get("source_method", "FIELD_VISIT"),
        water_source=validated_data.get("water_source", ""),
        sanitation_type=validated_data.get("sanitation_type", ""),
        electricity_access=validated_data.get("electricity_access", ""),
        waste_management=validated_data.get("waste_management", ""),
        responses=responses,
        notes=validated_data.get("notes", ""),
        verification_status="UNVERIFIED",
        created_by=actor,
    )
    record_event(
        action="surveys.observation.created",
        target=observation,
        actor=actor,
        metadata={"source_method": observation.source_method},
    )
    return observation


@transaction.atomic
def verify_survey_observation(
    *,
    observation_id,
    verification_status: str,
    note: str,
    actor,
) -> HouseholdSurveyObservation:
    if verification_status not in ALLOWED_VERIFICATION_TARGETS:
        raise ValidationError({"verification_status": "Choose VERIFIED or NEEDS_REVIEW."})
    observation = HouseholdSurveyObservation.objects.select_for_update().get(pk=observation_id)
    observation.verification_status = verification_status
    observation.verified_by = actor
    observation.verified_at = timezone.now()
    observation.verification_note = note.strip()[:1000]
    observation.save(
        update_fields=(
            "verification_status",
            "verified_by",
            "verified_at",
            "verification_note",
        )
    )
    record_event(
        action="surveys.observation.verified",
        target=observation,
        actor=actor,
        metadata={"verification_status": verification_status},
    )
    return observation
