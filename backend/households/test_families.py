from datetime import date

import pytest
from django.contrib.auth.models import Permission
from rest_framework.test import APIClient

from accounts.models import User
from profiling.models import FormDefinition, Resident

from .models import Family, Household, HouseholdMembership


def exercise_family_registry():
    """Also used inside a rollback transaction against local synthetic development."""
    user = User.objects.create_user(username="synthetic-family-registry-check")
    user.user_permissions.set(Permission.objects.filter(content_type__app_label="households"))
    client = APIClient(HTTP_HOST="localhost")
    client.force_authenticate(user)
    household_response = client.post("/api/v1/households/", {"label": "Synthetic household"})
    assert household_response.status_code == 201, household_response.data
    assert household_response["Cache-Control"] == "private, no-store"
    household = Household.objects.get(pk=household_response.data["id"])
    updated = client.patch(
        f"/api/v1/households/{household.pk}/",
        {
            "label": "Synthetic persisted household",
            "water_source": "LEVEL_II",
            "sanitation_type": "CLOSED_PIT",
            "address_text": "Synthetic test address",
        },
    )
    assert updated.status_code == 200
    household.refresh_from_db()
    assert household.label == "Synthetic persisted household"
    assert household.water_source == "LEVEL_II" and household.sanitation_type == "CLOSED_PIT"
    family = Family.objects.get(household=household, label="Family 1")
    other = Household.objects.create(label="Synthetic other household")
    foreign = Family.objects.create(household=other, label="Other family")
    form = FormDefinition.objects.create(module="residents", name="Synthetic family test")
    resident = Resident.objects.create(
        given_name="Synthetic", family_name="Family check", form_definition=form
    )
    membership = HouseholdMembership.objects.create(
        household=household,
        resident=resident,
        valid_from=date(2026, 1, 1),
        is_head=True,
        relationship="Head",
    )
    url = f"/api/v1/household-memberships/{membership.pk}/family/"
    bad = client.post(url, {"family": str(foreign.pk), "effective_date": "2026-02-01"})
    assert bad.status_code == 409
    membership.refresh_from_db()
    assert membership.valid_to is None
    same_day = client.post(url, {"family": str(family.pk), "effective_date": "2026-01-01"})
    assert same_day.status_code == 409
    changed = client.post(url, {"family": str(family.pk), "effective_date": "2026-02-01"})
    assert changed.status_code == 200, changed.data
    membership.refresh_from_db()
    assert membership.valid_to == date(2026, 1, 31)
    created = HouseholdMembership.objects.get(pk=changed.data["created_membership"]["id"])
    assert created.family == family and created.is_head and created.relationship == "Head"
    unassigned = client.post(
        f"/api/v1/household-memberships/{created.pk}/family/",
        {"family": None, "effective_date": "2026-03-01"},
        format="json",
    )
    assert unassigned.status_code == 200
    assert unassigned.data["created_membership"]["family"] is None
    assert unassigned.data["ended_membership"]["valid_to"] == "2026-02-28"
    assert (
        client.post(
            url, {"family": None, "effective_date": "2026-03-01"}, format="json"
        ).status_code
        == 409
    )
    assert (
        client.patch(
            f"/api/v1/household-memberships/{created.pk}/", {"family": str(foreign.pk)}
        ).status_code
        == 400
    )
    assert (
        client.patch(f"/api/v1/families/{family.pk}/", {"household": str(other.pk)}).status_code
        == 400
    )
    assert (
        client.post(
            "/api/v1/families/", {"household": str(household.pk), "label": "family 1"}
        ).status_code
        == 400
    )
    assert client.delete(f"/api/v1/families/{family.pk}/").status_code == 405
    assert client.patch(f"/api/v1/families/{family.pk}/", {"is_active": False}).status_code == 200
    created.refresh_from_db()
    assert created.family_id == family.pk
    assert client.get("/api/v1/families/").status_code == 200
    user.user_permissions.clear()
    user = User.objects.get(pk=user.pk)
    client.force_authenticate(user)
    assert client.get("/api/v1/families/").status_code == 403
    assert (
        client.post(
            f"/api/v1/household-memberships/{created.pk}/family/",
            {"family": None, "effective_date": "2026-03-01"},
            format="json",
        ).status_code
        == 403
    )


@pytest.mark.django_db
def test_family_registry_history_and_permissions():
    exercise_family_registry()
