"""Restricted read-only administrative security event projection."""

from django.contrib.auth import get_user_model
from django.db.models import Q
from rest_framework.exceptions import ValidationError

from audit.models import AuditEvent

from .admin_event_catalog import (
    ADMINISTRATIVE_ACTIONS,
    EVENT_CATALOG,
    EVENT_CATEGORIES,
    EVENT_OUTCOMES,
    SECURITY_ACTIONS,
)

PAGE_SIZE = 25
MAX_PAGE = 10000


def _event_page(params, *, allowed_actions):
    """Return classified events without exposing raw audit metadata."""

    allowed = {"page", "category", "outcome", "search"}

    if set(params.keys()) - allowed:
        raise ValidationError("Unsupported event filter.")

    if any(len(params.getlist(key)) != 1 for key in params):
        raise ValidationError("Duplicate event filter.")

    raw_page = params.get("page", "1")

    if not raw_page.isascii() or not raw_page.isdecimal() or len(raw_page) > 5:
        raise ValidationError("Invalid page.")

    page = int(raw_page)

    if not 1 <= page <= MAX_PAGE:
        raise ValidationError("Invalid page.")

    category = params.get("category", "")
    outcome = params.get("outcome", "")
    search = params.get("search", "").strip()

    if category and category not in EVENT_CATEGORIES:
        raise ValidationError("Invalid event category.")

    if outcome and outcome not in EVENT_OUTCOMES:
        raise ValidationError("Invalid event outcome.")

    if len(search) > 150 or any(
        ord(character) < 32 or ord(character) == 127 for character in search
    ):
        raise ValidationError("Invalid search.")

    actions = {
        action
        for action in allowed_actions
        if (not category or EVENT_CATALOG[action].category == category)
        and (not outcome or EVENT_CATALOG[action].outcome == outcome)
    }

    queryset = AuditEvent.objects.filter(
        action__in=actions,
        target_type=get_user_model()._meta.label_lower,
    )

    if search:
        matching_actions = {
            action
            for action in actions
            if search.casefold() in EVENT_CATALOG[action].label.casefold()
        }

        queryset = queryset.filter(
            Q(action__in=matching_actions) | Q(actor__username__icontains=search)
        )

    queryset = queryset.order_by("-occurred_at", "-id")

    offset = (page - 1) * PAGE_SIZE

    rows = list(
        queryset.values(
            "id",
            "occurred_at",
            "action",
            "actor__username",
        )[offset : offset + PAGE_SIZE + 1]
    )

    results = []

    for row in rows[:PAGE_SIZE]:
        definition = EVENT_CATALOG[row["action"]]

        results.append(
            {
                "id": str(row["id"]),
                "occurred_at": row["occurred_at"].isoformat(),
                "action": row["action"],
                "label": definition.label,
                "category": definition.category,
                "outcome": definition.outcome,
                "actor_username": row["actor__username"],
            }
        )

    return {
        "page": page,
        "page_size": PAGE_SIZE,
        "has_previous": page > 1,
        "has_next": (len(rows) > PAGE_SIZE and page < MAX_PAGE),
        "results": results,
    }


def security_event_page(params):
    """Return the restricted security event subset."""
    return _event_page(
        params,
        allowed_actions=SECURITY_ACTIONS,
    )


def administrative_audit_page(params):
    """Return explicitly classified administrative events."""
    return _event_page(
        params,
        allowed_actions=ADMINISTRATIVE_ACTIONS,
    )
