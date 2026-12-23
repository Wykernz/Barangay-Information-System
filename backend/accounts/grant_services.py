"""Transactional administration of explicitly supported individual grants.

HTTP callers must separately enforce authentication, CSRF, shared rate
limits, strict request serialization and denial auditing.
"""

from uuid import UUID

from django.core.exceptions import ValidationError
from django.db import transaction
from django.views.decorators.debug import sensitive_variables
from rest_framework.exceptions import PermissionDenied

from audit.services import record_event

from .admin_services import _lock_administration, _require_actor, _target
from .capabilities import Capability
from .credentials import validate_reactivation_input
from .grant_audit import GrantDenied
from .grant_policy import (
    require_assignable_grant,
    require_grant_target_eligibility,
)
from .mfa import verify_administrator_code
from .models import AdministratorMFA
from .principal_loader import stored_grant_is_compatible
from .session_security import SESSION_REVISION_KEY, administrator_mfa_is_valid
from .staff_identities import MAX_REVISION, validate_revision


def _require_grant_issuer(request):
    if (
        not request.user.is_authenticated
        or request.user.password_change_required
        or not administrator_mfa_is_valid(request)
    ):
        raise PermissionDenied("Verified administrator required.")

    _require_actor(request.user, Capability.SECURITY_MANAGE)


@sensitive_variables()
@transaction.atomic
def change_individual_grant(
    *,
    request,
    account_id,
    operation,
    capability,
    resource,
    record_id,
    expected_revision,
    reason,
    code,
    review_confirmed,
):
    """Change one supported grant and invalidate the target's sessions."""

    _lock_administration()
    _require_grant_issuer(request)

    if operation not in ("grant", "revoke"):
        raise ValidationError("Invalid permission operation.")

    if (
        not isinstance(capability, str)
        or not capability
        or len(capability) > 64
        or not isinstance(resource, str)
        or len(resource) > 64
        or (record_id is not None and not isinstance(record_id, UUID))
        or (record_id is None and resource != "")
        or (record_id is not None and not resource)
        or (operation == "grant" and record_id is None)
    ):
        raise ValidationError("Invalid permission scope.")

    reason = validate_reactivation_input(
        reason=reason,
        code=code,
        review_confirmed=review_confirmed,
    )
    revision = validate_revision(expected_revision)

    try:
        user, state = _target(request.user, account_id)
    except (ValidationError, PermissionDenied):
        raise GrantDenied("target_unavailable") from None

    try:
        role = require_grant_target_eligibility(
            actor_id=request.user.pk,
            user=user,
            state=state,
        )
    except PermissionDenied:
        raise GrantDenied("target_ineligible", target=user) from None

    if AdministratorMFA.objects.filter(authorization=state).exists():
        raise GrantDenied("target_ineligible", target=user)

    if state.revision != revision:
        raise GrantDenied("stale_revision", target=user)

    if revision >= MAX_REVISION:
        raise GrantDenied("revision_unavailable", target=user)

    grants = list(state.capability_grants.select_for_update().order_by("pk"))

    if operation == "grant":
        try:
            require_assignable_grant(
                role=role,
                capability=capability,
                resource=resource,
                record_id=record_id,
            )
        except PermissionDenied:
            raise GrantDenied("unsupported_permission", target=user) from None

        capability = Capability(capability).value

        if any(not stored_grant_is_compatible(role, row) for row in grants):
            raise GrantDenied("existing_grants_require_review", target=user)

    matching = state.capability_grants.filter(
        capability=capability,
        resource=resource,
        record_id=record_id,
    )

    if operation == "grant":
        if matching.exists():
            raise GrantDenied("already_assigned", target=user)

        if any(row.capability == capability and row.record_id is None for row in grants):
            raise GrantDenied("broader_permission_exists", target=user)

        from profiling.models import Resident

        resident = (
            Resident.objects.select_for_update().filter(pk=record_id, is_archived=False).first()
        )

        if resident is None:
            raise GrantDenied("record_unavailable", target=user)

    elif not matching.exists():
        raise GrantDenied("not_assigned", target=user)

    verified = verify_administrator_code(
        account_id=request.user.pk,
        revision=request.session.get(SESSION_REVISION_KEY),
        code=code,
    )

    if not verified:
        raise GrantDenied("mfa_rejected", target=user)

    if operation == "grant":
        state.capability_grants.create(
            capability=capability,
            resource=resource,
            record_id=record_id,
        )
    else:
        matching.delete()

    state.revision += 1
    state.save(update_fields=["revision"])

    record_event(
        action=(
            "accounts.admin.capability_granted"
            if operation == "grant"
            else "accounts.admin.capability_revoked"
        ),
        target=user,
        actor=request.user,
        metadata={
            "capability": capability,
            "resource": resource,
            "record_id": str(record_id) if record_id is not None else None,
            "role": role.value,
            "reason": reason,
            "review_confirmed": True,
            "previous_revision": revision,
            "revision": state.revision,
            "outcome": "success",
        },
    )

    return {
        "account_id": user.pk,
        "authorization_revision": str(state.revision),
        "operation": operation,
        "capability": capability,
        "resource": resource,
        "record_id": str(record_id) if record_id is not None else None,
    }
