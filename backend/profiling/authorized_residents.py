"""Capability-protected resident reads.

This viewset is intentionally not registered in the operational
router. Full profile serialization and write operations require
additional confidentiality and lifecycle enforcement.
"""

from rest_framework import serializers, viewsets
from rest_framework.permissions import IsAuthenticated

from accounts.api_authorization import (
    require_record_capability,
    scope_queryset,
)
from accounts.capabilities import Capability

from .models import Resident


class AuthorizedResidentDirectorySerializer(serializers.ModelSerializer):
    """Limited directory representation for isolated authorization tests."""

    class Meta:
        model = Resident
        fields = (
            "id",
            "reference",
            "given_name",
            "middle_name",
            "family_name",
            "suffix",
            "is_archived",
        )
        read_only_fields = fields


class AuthorizedResidentViewSet(viewsets.ReadOnlyModelViewSet):
    """Resident reads restricted by explicit capabilities and record scope."""

    serializer_class = AuthorizedResidentDirectorySerializer
    permission_classes = (IsAuthenticated,)
    http_method_names = ("get", "head", "options")

    queryset = Resident.objects.all()

    filterset_fields = ("is_archived",)

    search_fields = (
        "reference",
        "given_name",
        "middle_name",
        "family_name",
        "suffix",
    )

    ordering_fields = (
        "family_name",
        "given_name",
    )

    ordering = ("family_name", "given_name", "id")

    def get_queryset(self):
        return scope_queryset(
            self.request,
            super().get_queryset(),
            Capability.RESIDENT_VIEW,
            resource="resident",
        )

    def get_object(self):
        resident = super().get_object()

        require_record_capability(
            self.request,
            Capability.RESIDENT_VIEW,
            resource="resident",
            record_id=resident.pk,
        )

        return resident
