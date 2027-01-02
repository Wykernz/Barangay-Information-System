import secrets

from django.conf import settings
from django.db import models

from common.models import RecordedByModel


def generate_survey_reference() -> str:
    return f"SRV-{secrets.token_hex(5).upper()}"


SURVEY_SOURCE_METHOD_CHOICES = (
    ("FIELD_VISIT", "Field visit"),
    ("OFFICE_INTERVIEW", "Office interview"),
    ("DOCUMENT_REVIEW", "Document review"),
    ("OTHER", "Other"),
)

SURVEY_WATER_CHOICES = (
    ("LEVEL_I", "Level I"),
    ("LEVEL_II", "Level II"),
    ("LEVEL_III", "Level III"),
)

SURVEY_SANITATION_CHOICES = (
    ("FLUSH_SEPTIC", "Flush-type toilet with septic tank"),
    ("CLOSED_PIT", "Closed pit"),
    ("OPEN_PIT", "Open pit"),
    ("OTHER", "Other"),
    ("NONE", "None"),
)

SURVEY_ELECTRICITY_CHOICES = (
    ("GRID", "Grid connection"),
    ("OFF_GRID", "Off-grid / solar / generator"),
    ("NONE", "None"),
)

SURVEY_WASTE_CHOICES = (
    ("COLLECTED", "Collected"),
    ("COMPOSTED", "Composted"),
    ("SEGREGATED", "Segregated"),
    ("OTHER", "Other"),
    ("NONE", "None"),
)

SURVEY_VERIFICATION_CHOICES = (
    ("UNVERIFIED", "Unverified"),
    ("VERIFIED", "Verified"),
    ("NEEDS_REVIEW", "Needs review"),
)


class HouseholdSurveyObservation(RecordedByModel):
    reference = models.CharField(
        max_length=20,
        unique=True,
        default=generate_survey_reference,
        editable=False,
    )
    household = models.ForeignKey(
        "households.Household",
        on_delete=models.PROTECT,
        related_name="survey_observations",
    )
    housing_unit = models.ForeignKey(
        "households.HousingUnit",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="survey_observations",
    )
    form_definition = models.ForeignKey(
        "profiling.FormDefinition",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="survey_observations",
    )
    observed_on = models.DateField()
    source_method = models.CharField(
        max_length=24,
        choices=SURVEY_SOURCE_METHOD_CHOICES,
        default="FIELD_VISIT",
    )
    water_source = models.CharField(
        max_length=20,
        choices=SURVEY_WATER_CHOICES,
        blank=True,
        default="",
    )
    sanitation_type = models.CharField(
        max_length=20,
        choices=SURVEY_SANITATION_CHOICES,
        blank=True,
        default="",
    )
    electricity_access = models.CharField(
        max_length=20,
        choices=SURVEY_ELECTRICITY_CHOICES,
        blank=True,
        default="",
    )
    waste_management = models.CharField(
        max_length=20,
        choices=SURVEY_WASTE_CHOICES,
        blank=True,
        default="",
    )
    responses = models.JSONField(default=dict, blank=True)
    notes = models.TextField(blank=True, default="", max_length=2000)
    verification_status = models.CharField(
        max_length=20,
        choices=SURVEY_VERIFICATION_CHOICES,
        default="UNVERIFIED",
    )
    verified_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
    )
    verified_at = models.DateTimeField(null=True, blank=True)
    verification_note = models.TextField(blank=True, default="", max_length=1000)

    class Meta:
        ordering = ("-observed_on", "-created_at", "-id")
