"""Load explicit authorization state from trusted database records."""

from .authorization import Grant, Principal, RecordScope
from .capabilities import Capability, Decision, Role, policy_decision
from .lifecycle import authenticated_access_allowed
from .models import AccountAuthorization


def validate_stored_grant(role: Role, row) -> Grant:
    """Validate a stored grant using the principal loader's rules."""
    capability = Capability(row.capability)

    if policy_decision(role, capability) != Decision.RESTRICTED:
        raise ValueError("Grant is incompatible with the role policy.")

    if row.record_id is None:
        if row.resource:
            raise ValueError("Global grant has an invalid resource.")
        scope = None
    else:
        if not row.resource:
            raise ValueError("Record grant requires a resource.")
        scope = RecordScope(row.resource, row.record_id)

    return Grant(capability, scope)


def stored_grant_is_compatible(role: Role | None, row) -> bool:
    """Inspect structural compatibility without authorizing access."""
    if role is None:
        return False

    try:
        validate_stored_grant(role, row)
    except (TypeError, ValueError):
        return False

    return True


def load_principal(user) -> Principal | None:
    """Load current account state without inheriting Django permissions."""
    if getattr(user, "is_authenticated", False) is not True:
        return None

    if getattr(user, "is_active", False) is not True:
        return None

    account_id = getattr(user, "pk", None)

    if type(account_id) is not int or account_id <= 0:
        return None

    try:
        state = (
            AccountAuthorization.objects.select_related("account")
            .prefetch_related("capability_grants")
            .get(account_id=account_id)
        )
    except AccountAuthorization.DoesNotExist:
        return None

    if (
        not authenticated_access_allowed(state.account, state)
        or state.account.password_change_required
    ):
        return None

    try:
        role = Role(state.role)
        grants = set()

        for row in state.capability_grants.all():
            grants.add(validate_stored_grant(role, row))

    except (TypeError, ValueError):
        return None

    return Principal(
        account_id=state.account_id,
        role=role,
        authenticated=True,
        active=True,
        grants=frozenset(grants),
    )
