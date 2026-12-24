"""Isolated capability-protected resident registration and updates.

Only explicitly supported fields may be written. Confidential
fields, custom forms, photos and lifecycle changes are deferred.
This viewset must not be registered in the operational router yet.
"""

from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from accounts.api_authorization import (
    require_all_capabilities,
    require_capability,
)
from accounts.authorization import RecordScope
from accounts.capabilities import Capability

from .authorized_residents import (
    AuthorizedResidentDirectorySerializer,
    AuthorizedResidentViewSet,
)
from .models import Resident
from .resident_records import (
    resident_write_transaction,
    save_resident_profile,
)


class AuthorizedResidentWriteSerializer(serializers.ModelSerializer):
    """Validate only the fields supported by this implementation batch."""

    class Meta:
        model = Resident
        fields = (
            "given_name",
            "middle_name",
            "family_name",
            "suffix",
            "birth_date",
        )

    def to_internal_value(self, data):
        allowed = set(self.fields)

        if self.instance is not None:
            allowed.remove("birth_date")

        if set(data) - allowed:
            raise ValidationError(
                {"non_field_errors": ["The request contains unsupported profile fields."]}
            )

        return super().to_internal_value(data)

    def validate_birth_date(self, value):
        if value and value > timezone.localdate():
            raise ValidationError("Birthdate cannot be in the future.")

        return value

    def validate(self, attrs):
        if self.instance is None and attrs.get("birth_date") is None:
            raise ValidationError(
                {"birth_date": "Birthdate is required when registering a resident."}
            )

        if not attrs:
            raise ValidationError("Provide at least one supported field.")

        return attrs

    def create(self, validated_data):
        return save_resident_profile(
            actor=self.context["request"].user,
            validated_data=validated_data,
        )

    def update(self, instance, validated_data):
        return save_resident_profile(
            actor=self.context["request"].user,
            validated_data=validated_data,
            instance=instance,
        )


class AuthorizedResidentWriteViewSet(AuthorizedResidentViewSet):
    """Protected reads and restricted transactional writes."""

    http_method_names = ("get", "post", "patch", "head", "options")

    def get_queryset(self):
        queryset = super().get_queryset()

        if self.action == "partial_update":
            queryset = queryset.select_for_update(of=("self",))

        return queryset

    def get_serializer_class(self):
        if self.action in ("create", "partial_update"):
            return AuthorizedResidentWriteSerializer

        return AuthorizedResidentDirectorySerializer

    def directory_response(self, resident, response_status):
        serializer = AuthorizedResidentDirectorySerializer(
            resident,
            context=self.get_serializer_context(),
        )

        response = Response(serializer.data, status=response_status)
        response["Cache-Control"] = "private, no-store"
        return response

    def create(self, request, *args, **kwargs):
        with resident_write_transaction():
            require_capability(request, Capability.RESIDENT_CREATE)

            serializer = self.get_serializer(data=request.data)
            serializer.is_valid(raise_exception=True)

            require_capability(request, Capability.RESIDENT_CREATE)

            resident = serializer.save()

            return self.directory_response(
                resident,
                status.HTTP_201_CREATED,
            )

    def partial_update(self, request, *args, **kwargs):
        with resident_write_transaction():
            resident = self.get_object()

            scope = RecordScope("resident", resident.pk)

            capabilities = (
                Capability.RESIDENT_VIEW,
                Capability.RESIDENT_UPDATE,
            )

            require_all_capabilities(
                request,
                capabilities,
                scope=scope,
            )

            if resident.is_archived:
                raise PermissionDenied("Archived residents cannot be edited.")

            serializer = self.get_serializer(
                resident,
                data=request.data,
                partial=True,
            )

            serializer.is_valid(raise_exception=True)

            require_all_capabilities(
                request,
                capabilities,
                scope=scope,
            )

            updated = serializer.save()

            return self.directory_response(
                updated,
                status.HTTP_200_OK,
            )
