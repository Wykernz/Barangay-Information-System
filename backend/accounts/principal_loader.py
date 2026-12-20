"""Load explicit authorization state from trusted database records."""

from .authorization import Grant, Principal, RecordScope
from .capabilities import Capability, Decision, Role, policy_decision
from .lifecycle import authenticated_access_allowed
from .models import AccountAuthorization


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
            capability = Capability(row.capability)

            if policy_decision(role, capability) != Decision.RESTRICTED:
                return None

            if row.record_id is None:
                if row.resource:
                    return None
                scope = None
            else:
                if not row.resource:
                    return None
                scope = RecordScope(row.resource, row.record_id)

            grants.add(Grant(capability, scope))

    except (TypeError, ValueError):
        return None

    return Principal(
        account_id=state.account_id,
        role=role,
        authenticated=True,
        active=True,
        grants=frozenset(grants),
    )
