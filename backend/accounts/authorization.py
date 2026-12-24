"""Fail-closed authorization evaluation.

Inputs must originate from trusted server-side account and grant
records, never from client-supplied roles or permissions.

This evaluator does not load accounts, filter querysets, or enforce
authorization on existing endpoints by itself.
"""

from dataclasses import dataclass
from uuid import UUID

from .capabilities import Capability, Decision, Role, policy_decision


@dataclass(frozen=True, slots=True)
class RecordScope:
    resource: str
    record_id: UUID

    def __post_init__(self):
        if not isinstance(self.resource, str) or not self.resource.strip():
            raise ValueError("A resource is required.")
        if not isinstance(self.record_id, UUID):
            raise ValueError("A UUID record identifier is required.")


@dataclass(frozen=True, slots=True)
class Grant:
    capability: Capability
    scope: RecordScope | None = None

    def __post_init__(self):
        if not isinstance(self.capability, Capability):
            raise ValueError("A valid capability is required.")
        if self.scope is not None and not isinstance(self.scope, RecordScope):
            raise ValueError("Invalid grant scope.")


@dataclass(frozen=True, slots=True)
class Principal:
    account_id: int
    role: Role
    authenticated: bool
    active: bool
    grants: frozenset[Grant] = frozenset()


def is_authorized(
    principal: Principal | None,
    capability: Capability | str,
    *,
    scope: RecordScope | None = None,
) -> bool:
    """Evaluate one capability against trusted account state."""
    if not isinstance(principal, Principal):
        return False

    if principal.authenticated is not True or principal.active is not True:
        return False

    if type(principal.account_id) is not int or principal.account_id <= 0:
        return False

    if not isinstance(principal.role, Role):
        return False

    if scope is not None and not isinstance(scope, RecordScope):
        return False

    if not isinstance(principal.grants, frozenset):
        return False

    if any(not isinstance(grant, Grant) for grant in principal.grants):
        return False

    try:
        capability = Capability(capability)
    except (TypeError, ValueError):
        return False

    decision = policy_decision(principal.role, capability)

    if decision == Decision.DENIED:
        return False

    if decision == Decision.ALLOWED:
        return True

    # A restricted grant must match the requested capability.
    # A record-specific grant never authorizes an unscoped request.
    return any(
        grant.capability == capability
        and (grant.scope is None or (scope is not None and grant.scope == scope))
        for grant in principal.grants
    )
