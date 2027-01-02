"""Read-only, database-backed counts and audited aggregate exports."""

import csv
import io
from datetime import date

from django.conf import settings
from django.db import transaction
from django.db.models import Count, Q
from django.http import HttpResponse
from django.utils import timezone
from drf_spectacular.utils import OpenApiTypes, extend_schema
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from appointments.models import Appointment
from audit.services import record_event
from cases.models import ComplaintCase
from cases.permissions import CASE_ACCESS_GROUPS
from households.models import Family, Household, HouseholdOccupancy, HousingUnit
from profiling.models import Resident


class AppointmentSummarySerializer(serializers.Serializer):
    total = serializers.IntegerField()
    scheduled = serializers.IntegerField()
    approved = serializers.IntegerField()
    completed = serializers.IntegerField()
    cancelled = serializers.IntegerField()
    rejected = serializers.IntegerField()
    no_show = serializers.IntegerField()


class CaseSummarySerializer(serializers.Serializer):
    total = serializers.IntegerField()
    open = serializers.IntegerField()
    resolved = serializers.IntegerField()
    withdrawn = serializers.IntegerField()
    referred = serializers.IntegerField()
    closed = serializers.IntegerField()


class OverviewSerializer(serializers.Serializer):
    as_of = serializers.DateField()
    registered_persons = serializers.IntegerField()
    verified_residents = serializers.IntegerField()
    active_households = serializers.IntegerField()
    registered_families = serializers.IntegerField(allow_null=True)
    housing_units = serializers.IntegerField()
    occupied_units = serializers.IntegerField()
    mapped_units = serializers.IntegerField(allow_null=True)
    appointments_summary = AppointmentSummarySerializer(allow_null=True)
    cases_summary = CaseSummarySerializer(allow_null=True)
    age_groups = serializers.DictField(child=serializers.IntegerField())
    household_sizes = serializers.DictField(child=serializers.IntegerField())
    water_sources = serializers.DictField(child=serializers.IntegerField())
    sanitation = serializers.DictField(child=serializers.IntegerField())
    data_quality = serializers.DictField(child=serializers.IntegerField())
    residency = serializers.DictField(child=serializers.IntegerField())
    sex = serializers.DictField(child=serializers.IntegerField())


AGE_GROUPS = (
    (5, "Early Childhood (0-5)"),
    (12, "Children (6-12)"),
    (17, "Teenagers / Adolescents (13-17)"),
    (24, "Young Adults (18-24)"),
    (34, "Adults (25-34)"),
    (44, "Middle Adults (35-44)"),
    (59, "Older Adults (45-59)"),
    (74, "Senior Citizens (60-74)"),
)


def birthdate_cutoff(today: date, years: int) -> date:
    """Return the birthday cutoff, including leap-year handling."""
    target_year = today.year - years

    try:
        return today.replace(year=target_year)
    except ValueError:
        return date(target_year, 2, 28)


def choice_distribution(queryset, field_name, choices):
    """Return stable display labels, including unknown values as not recorded."""
    labels = {value: label for value, label in choices}
    result = {label: 0 for label in labels.values()}
    result["Not recorded"] = 0

    for value, count in queryset.order_by().values_list(field_name).annotate(count=Count("id")):
        result[labels.get(value, "Not recorded")] += count

    return result


def resident_statistics(persons, today):
    """Calculate resident statistics in one database aggregation."""
    aggregates = {
        "registered_persons": Count("id"),
        "verified_residents": Count(
            "id",
            filter=Q(
                residency_classification="RESIDENT",
                verification_status=Resident.VerificationStatus.VERIFIED,
            ),
        ),
        "missing_birthdate": Count(
            "id",
            filter=Q(birth_date__isnull=True),
        ),
        "awaiting_verification": Count(
            "id",
            filter=~Q(verification_status=Resident.VerificationStatus.VERIFIED),
        ),
        "pending_classification": Count(
            "id",
            filter=Q(residency_classification__isnull=True),
        ),
        "resident_count": Count(
            "id",
            filter=Q(residency_classification="RESIDENT"),
        ),
        "non_resident_count": Count(
            "id",
            filter=Q(residency_classification="NON_RESIDENT"),
        ),
        "male_count": Count(
            "id",
            filter=Q(sex="Male"),
        ),
        "female_count": Count(
            "id",
            filter=Q(sex="Female"),
        ),
        "other_sex_count": Count(
            "id",
            filter=~Q(sex__in=("Male", "Female")),
        ),
    }

    previous_cutoff = None

    for index, (maximum_age, _) in enumerate(AGE_GROUPS):
        cutoff = birthdate_cutoff(today, maximum_age + 1)

        condition = Q(birth_date__gt=cutoff)

        if previous_cutoff is not None:
            condition &= Q(birth_date__lte=previous_cutoff)

        aggregates[f"age_group_{index}"] = Count(
            "id",
            filter=condition,
        )

        previous_cutoff = cutoff

    aggregates["age_75_plus"] = Count(
        "id",
        filter=Q(birth_date__lte=previous_cutoff),
    )

    counts = persons.aggregate(**aggregates)

    age_groups = {
        label: counts[f"age_group_{index}"] for index, (_, label) in enumerate(AGE_GROUPS)
    }

    age_groups["75+ (classification pending)"] = counts["age_75_plus"]
    age_groups["Not recorded"] = counts["missing_birthdate"]

    return counts, age_groups


def household_size_distribution(active_households, today):
    """Count household sizes using currently effective memberships."""
    current_members = Q(memberships__valid_from__lte=today) & (
        Q(memberships__valid_to__isnull=True) | Q(memberships__valid_to__gte=today)
    )

    household_sizes = {label: 0 for label in ("0", "1", "2-3", "4-5", "6+")}

    member_counts = active_households.annotate(
        current_member_count=Count(
            "memberships",
            filter=current_members,
            distinct=True,
        )
    ).values_list("current_member_count", flat=True)

    for member_count in member_counts.iterator():
        label = (
            "0"
            if member_count == 0
            else "1"
            if member_count == 1
            else "2-3"
            if member_count <= 3
            else "4-5"
            if member_count <= 5
            else "6+"
        )

        household_sizes[label] += 1

    return household_sizes


def _csv_cell(value: object) -> str:
    """Neutralize spreadsheet formula prefixes on exported text cells."""
    text = str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{text}"
    return text


def _build_appointments_summary(user) -> dict | None:
    if not user.has_perm("appointments.view_appointment"):
        return None
    counts = Appointment.objects.aggregate(
        total=Count("id"),
        scheduled=Count("id", filter=Q(status="SCHEDULED")),
        approved=Count("id", filter=Q(status="APPROVED")),
        completed=Count("id", filter=Q(status="COMPLETED")),
        cancelled=Count("id", filter=Q(status="CANCELLED")),
        rejected=Count("id", filter=Q(status="REJECTED")),
        no_show=Count("id", filter=Q(status="NO_SHOW")),
    )
    return counts


def _build_cases_summary(user) -> dict | None:
    # Explicit case-group membership only; never implied by superuser or generic admin.
    explicit_case_access = bool(
        user.is_authenticated
        and user.is_active
        and user.groups.filter(name__in=CASE_ACCESS_GROUPS).exists()
        and user.has_perm("cases.view_complaintcase")
    )
    if not explicit_case_access:
        return None
    return ComplaintCase.objects.aggregate(
        total=Count("id"),
        open=Count("id", filter=Q(status__in=("REGISTERED", "ASSIGNED", "IN_REVIEW"))),
        resolved=Count("id", filter=Q(status="RESOLVED")),
        withdrawn=Count("id", filter=Q(status="WITHDRAWN")),
        referred=Count("id", filter=Q(status="REFERRED")),
        closed=Count("id", filter=Q(status="CLOSED")),
    )


def build_overview_payload(user) -> dict:
    required = (
        "profiling.view_resident",
        "households.view_household",
        "households.view_housingunit",
    )

    if not user.has_perms(required):
        raise PermissionDenied("Overview requires registry view permissions.")

    today = timezone.localdate()

    persons = Resident.objects.filter(is_archived=False)

    resident_counts, age_groups = resident_statistics(
        persons,
        today,
    )

    active_households = Household.objects.filter(is_active=True)

    household_counts = active_households.aggregate(
        total=Count("id"),
        missing_water_source=Count(
            "id",
            filter=Q(water_source__isnull=True),
        ),
        missing_sanitation=Count(
            "id",
            filter=Q(sanitation_type__isnull=True),
        ),
    )

    household_sizes = household_size_distribution(
        active_households,
        today,
    )

    current_occupancies = HouseholdOccupancy.objects.filter(
        household__is_active=True,
        valid_from__lte=today,
    ).filter(Q(valid_to__isnull=True) | Q(valid_to__gte=today))

    units = HousingUnit.objects.filter(is_active=True)

    housing_unit_count = units.count()

    occupied_unit_count = (
        current_occupancies.filter(housing_unit__in=units)
        .order_by()
        .values("housing_unit_id")
        .distinct()
        .count()
    )

    unoccupied_unit_count = units.exclude(
        id__in=current_occupancies.values("housing_unit_id")
    ).count()

    mapped_units = None

    if settings.GIS_ENABLED and user.has_perm("gis.view_housinglocation"):
        from gis.models import HousingLocation

        mapped_units = (
            HousingLocation.objects.filter(
                housing_unit__in=units,
                superseded_by__isnull=True,
            )
            .order_by()
            .values("housing_unit_id")
            .distinct()
            .count()
        )

    registered_families = (
        Family.objects.filter(
            is_active=True,
            household__is_active=True,
        ).count()
        if user.has_perm("households.view_family")
        else None
    )

    return {
        "as_of": today,
        "registered_persons": resident_counts["registered_persons"],
        "verified_residents": resident_counts["verified_residents"],
        "active_households": household_counts["total"],
        "registered_families": registered_families,
        "housing_units": housing_unit_count,
        "occupied_units": occupied_unit_count,
        "mapped_units": mapped_units,
        "appointments_summary": _build_appointments_summary(user),
        "cases_summary": _build_cases_summary(user),
        "age_groups": age_groups,
        "household_sizes": household_sizes,
        "water_sources": choice_distribution(
            active_households,
            "water_source",
            Household._meta.get_field("water_source").choices,
        ),
        "sanitation": choice_distribution(
            active_households,
            "sanitation_type",
            Household._meta.get_field("sanitation_type").choices,
        ),
        "data_quality": {
            "Residents missing birthdate": resident_counts["missing_birthdate"],
            "Residents awaiting verification": resident_counts["awaiting_verification"],
            "Residents missing residency classification": resident_counts["pending_classification"],
            "Households missing water source": household_counts["missing_water_source"],
            "Households missing sanitation": household_counts["missing_sanitation"],
            "Housing units without current occupancy": unoccupied_unit_count,
        },
        "residency": {
            "Resident": resident_counts["resident_count"],
            "Non-resident": resident_counts["non_resident_count"],
            "Pending classification": resident_counts["pending_classification"],
        },
        "sex": {
            "Male": resident_counts["male_count"],
            "Female": resident_counts["female_count"],
            "Other or not recorded": resident_counts["other_sex_count"],
        },
    }


@extend_schema(responses=OverviewSerializer)
@api_view(["GET"])
@permission_classes([IsAuthenticated])
def overview(request):
    return Response(build_overview_payload(request.user))


@extend_schema(request=None, responses={(200, "text/csv"): OpenApiTypes.BINARY})
@api_view(["POST"])
@permission_classes([IsAuthenticated])
@transaction.atomic
def summary_export(request):
    """Server-audited aggregate CSV export (zero personal details)."""
    payload = build_overview_payload(request.user)
    appointments = payload["appointments_summary"]
    cases = payload["cases_summary"]

    included_sections = ["registry"]
    if payload["registered_families"] is not None:
        included_sections.append("families")
    if payload["mapped_units"] is not None:
        included_sections.append("gis_recorded_locations")
    if appointments is not None:
        included_sections.append("appointments")
    if cases is not None:
        included_sections.append("cases")

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["Metric", "Count"])
    rows = [
        ("Reporting date (as of)", payload["as_of"].isoformat()),
        ("Registered persons", payload["registered_persons"]),
        ("Verified residents", payload["verified_residents"]),
        ("Active households", payload["active_households"]),
        (
            "Registered families",
            payload["registered_families"]
            if payload["registered_families"] is not None
            else "Unavailable",
        ),
        ("Active housing units", payload["housing_units"]),
        ("Occupied housing units", payload["occupied_units"]),
        (
            "Housing units with recorded locations",
            payload["mapped_units"] if payload["mapped_units"] is not None else "Unavailable",
        ),
        (
            "Appointments (total)",
            appointments["total"] if appointments is not None else "Unavailable",
        ),
        (
            "Appointments (active scheduled/approved)",
            (appointments["scheduled"] + appointments["approved"])
            if appointments is not None
            else "Unavailable",
        ),
        (
            "Complaints & cases (total)",
            cases["total"] if cases is not None else "Unavailable",
        ),
        (
            "Complaints & cases (open)",
            cases["open"] if cases is not None else "Unavailable",
        ),
    ]
    for label, value in rows:
        writer.writerow([_csv_cell(label), _csv_cell(value)])

    record_event(
        action="reports.summary_export",
        target=request.user,
        actor=request.user,
        metadata={"format": "csv", "included_sections": included_sections},
    )

    response = HttpResponse(buffer.getvalue(), content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = 'attachment; filename="payahan-bims-operational-summary.csv"'
    response["Cache-Control"] = "private, no-store"
    return response
