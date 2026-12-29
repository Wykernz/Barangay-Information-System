"""Resident directory demographic filters."""

from datetime import date
from zoneinfo import ZoneInfo

from django.utils import timezone
from rest_framework.exceptions import ValidationError


AGE_GROUPS = {
    "Early Childhood (0–5 years)": (0, 5),
    "Children (6–12 years)": (6, 12),
    "Teenagers / Adolescents (13–17 years)": (13, 17),
    "Young Adults (18–24 years)": (18, 24),
    "Adults (25–34 years)": (25, 34),
    "Middle Adults (35–44 years)": (35, 44),
    "Older Adults (45–59 years)": (45, 59),
    "Senior Citizens (60–74 years)": (60, 74),
}

MANILA = ZoneInfo("Asia/Manila")


def birthday_cutoff(as_of: date, years: int) -> date:
    """Latest birthdate with at least the specified completed years."""
    year = as_of.year - years

    try:
        return as_of.replace(year=year)
    except ValueError:
        # February 29 in a non-leap target year.
        return date(year, 2, 28)


def filter_resident_category(queryset, category, as_of=None):
    """Preserve existing resident-only demographic semantics."""
    if not category:
        return queryset

    if category not in AGE_GROUPS and category not in {
        "male",
        "female",
        "birthdate-missing",
        "senior",
    }:
        raise ValidationError({
            "category": "Unsupported resident directory category.",
        })

    as_of = as_of or timezone.localdate(timezone=MANILA)

    queryset = queryset.filter(
        residency_classification="RESIDENT",
    )

    if category == "male":
        return queryset.filter(sex="Male")

    if category == "female":
        return queryset.filter(sex="Female")

    if category == "birthdate-missing":
        return queryset.filter(birth_date__isnull=True)

    if category == "senior":
        return queryset.filter(
            birth_date__lte=birthday_cutoff(as_of, 60),
        )

    minimum, maximum = AGE_GROUPS[category]

    return queryset.filter(
        birth_date__lte=birthday_cutoff(as_of, minimum),
        birth_date__gt=birthday_cutoff(as_of, maximum + 1),
    )
