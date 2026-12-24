"""Reusable API authorization and queryset scope enforcement.

This module is opt-in. Existing endpoints remain unchanged until
their capability mappings and account migration are approved.
"""

from uuid import UUID

from rest_framework.exceptions import PermissionDenied

from .authorization import Grant, Principal, RecordScope, is_authorized
from .capabilities import Capability
from .principal_loader import load_principal


def _deny():
    raise PermissionDenied("You are not authorized to perform this operation.")


def _resolve_capability(capability):
    try:
        return Capability(capability)
    except (TypeError, ValueError):
        _deny()


def require_capability(request, capability, *, scope=None):
    """Require a capability using fresh database authorization."""
    capability = _resolve_capability(capability)
    principal = load_principal(request.user)

    if not is_authorized(principal, capability, scope=scope):
        _deny()

    return principal


def require_record_capability(request, capability, *, resource, record_id):
    """Authorize a trusted resource and its UUID identifier."""
    try:
        scope = RecordScope(resource, record_id)
    except (TypeError, ValueError):
        _deny()

    return require_capability(request, capability, scope=scope)


def scope_queryset(request, queryset, capability, *, resource):
    """Restrict a UUID-primary-key queryset before serialization."""
    capability = _resolve_capability(capability)

    if not isinstance(resource, str) or not resource.strip():
        _deny()

    principal = load_principal(request.user)

    if not isinstance(principal, Principal):
        _deny()

    if is_authorized(principal, capability):
        return queryset

    if not isinstance(principal.grants, frozenset):
        _deny()

    if any(not isinstance(grant, Grant) for grant in principal.grants):
        _deny()

    record_ids = {
        grant.scope.record_id
        for grant in principal.grants
        if grant.capability == capability
        and isinstance(grant.scope, RecordScope)
        and grant.scope.resource == resource
        and isinstance(grant.scope.record_id, UUID)
        and is_authorized(
            principal,
            capability,
            scope=grant.scope,
        )
    }

    if not record_ids:
        _deny()

    return queryset.filter(pk__in=record_ids)


def require_all_capabilities(request, capabilities, *, scope=None):
    """Require every declared capability against one fresh principal."""
    capabilities = tuple(_resolve_capability(capability) for capability in capabilities)

    if not capabilities:
        _deny()

    principal = load_principal(request.user)

    if not all(is_authorized(principal, capability, scope=scope) for capability in capabilities):
        _deny()

    return principal
