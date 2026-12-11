"""Protected status of the configured authoritative boundary selection."""

from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from .models import BoundarySelection
from .validation_api import (
    GeographicValidationPermission,
    boundary_availability,
    configured_scope,
)


class BoundaryStatusSerializer(serializers.Serializer):
    available = serializers.BooleanField()
    reason = serializers.CharField(allow_null=True)
    selection_revision = serializers.UUIDField(allow_null=True)
    boundary_version_id = serializers.UUIDField(allow_null=True)
    version = serializers.CharField(allow_null=True)
    geometry_digest = serializers.CharField(allow_null=True)


@extend_schema(responses=BoundaryStatusSerializer)
@api_view(["GET"])
@permission_classes([GeographicValidationPermission])
def boundary_status(request):
    """Return selected approved metadata only to explicitly authorized staff."""
    scope = configured_scope()
    selection = (
        BoundarySelection.objects.select_related("active_boundary").filter(scope_key=scope).first()
        if scope is not None
        else None
    )
    reason = "SCOPE_NOT_CONFIGURED" if scope is None else boundary_availability(selection, scope)
    boundary = selection.active_boundary if selection is not None and reason is None else None
    return Response(
        {
            "available": reason is None,
            "reason": reason,
            "selection_revision": selection.revision if selection is not None else None,
            "boundary_version_id": boundary.pk if boundary is not None else None,
            "version": boundary.version if boundary is not None else None,
            "geometry_digest": boundary.geometry_digest if boundary is not None else None,
        }
    )
