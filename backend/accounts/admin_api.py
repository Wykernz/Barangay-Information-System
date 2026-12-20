"""Dedicated administrator API; not registered for public access."""

import logging

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.views.decorators.debug import sensitive_variables
from drf_spectacular.utils import extend_schema, extend_schema_field
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from common.rate_limits import (
    Budget,
    LimiterUnavailable,
    consume,
    rejection,
)

from .activation import issue_activation
from .admin_services import (
    _lock_administration,
    change_account_role,
    deactivate_account,
    provision_account,
    revoke_account_sessions,
)
from .api_authorization import require_capability
from .capabilities import Capability, Role
from .credentials import (
    account_reactivation_eligible,
    issue_temporary_password,
    reactivate_account,
    validate_reactivation_input,
)
from .mfa import MFAUnavailable
from .models import AccountAuthorization, User
from .principal_loader import load_principal
from .reactivation_audit import ReactivationDenied, record_reactivation_denial
from .session_security import administrator_mfa_is_valid

logger = logging.getLogger(__name__)


class AdministratorPermission(BasePermission):
    """Require explicit administrator access and a current session."""

    def has_permission(self, request, view):
        if request.user.is_authenticated and request.user.password_change_required:
            return False
        if not administrator_mfa_is_valid(request):
            return False

        principal = load_principal(request.user)

        return principal is not None and principal.role == Role.SYSTEM_ADMIN


class StrictInputSerializer(serializers.Serializer):
    def to_internal_value(self, data):
        from collections.abc import Mapping

        if not isinstance(data, Mapping):
            raise ValidationError("Expected an object.")

        if set(data) - set(self.fields):
            raise ValidationError({"non_field_errors": ["Unsupported request fields."]})

        return super().to_internal_value(data)


class ProvisionSerializer(StrictInputSerializer):
    username = serializers.CharField(max_length=150)
    display_name = serializers.CharField(max_length=150)
    role = serializers.ChoiceField(
        choices=[
            Role.BARANGAY_ADMIN.value,
            Role.BARANGAY_STAFF.value,
            Role.HEALTH_WORKER.value,
        ]
    )


class RoleSerializer(StrictInputSerializer):
    role = serializers.ChoiceField(
        choices=[
            Role.BARANGAY_ADMIN.value,
            Role.BARANGAY_STAFF.value,
            Role.HEALTH_WORKER.value,
        ]
    )


class EmptySerializer(StrictInputSerializer):
    pass


class ReactivationSerializer(StrictInputSerializer):
    reason = serializers.CharField(
        min_length=10,
        max_length=500,
    )
    code = serializers.CharField(
        min_length=6,
        max_length=6,
        trim_whitespace=False,
        write_only=True,
    )
    review_confirmed = serializers.BooleanField()

    def to_internal_value(self, data):
        if not isinstance(data, dict):
            raise ValidationError({"non_field_errors": ["Expected an object."]})

        if set(data) != {"reason", "code", "review_confirmed"}:
            raise ValidationError({"non_field_errors": ["Invalid reactivation request fields."]})

        try:
            validate_reactivation_input(
                reason=data["reason"],
                code=data["code"],
                review_confirmed=data["review_confirmed"],
            )
        except DjangoValidationError as error:
            raise ValidationError({"non_field_errors": error.messages}) from None

        return super().to_internal_value(data)


class AccountDirectorySerializer(serializers.ModelSerializer):
    inactive_reason = serializers.SerializerMethodField()
    reactivation_eligible = serializers.SerializerMethodField()

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_inactive_reason(self, obj):
        state = getattr(obj, "authorization_state", None)
        return state.inactive_reason if state else None

    @extend_schema_field(serializers.BooleanField())
    def get_reactivation_eligible(self, obj):
        state = getattr(obj, "authorization_state", None)
        return account_reactivation_eligible(obj, state)

    display_name = serializers.SerializerMethodField()
    role = serializers.SerializerMethodField()
    managed = serializers.SerializerMethodField()
    protected = serializers.SerializerMethodField()
    initial_activation_pending = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = (
            "id",
            "username",
            "display_name",
            "role",
            "is_active",
            "managed",
            "protected",
            "initial_activation_pending",
            "inactive_reason",
            "reactivation_eligible",
            "date_joined",
            "last_login",
        )
        read_only_fields = fields

    def get_display_name(self, obj: User) -> str:
        return obj.get_full_name().strip() or obj.username

    def get_role(self, obj: User) -> str | None:
        state = getattr(obj, "authorization_state", None)
        return state.role if state else None

    def get_managed(self, obj: User) -> bool:
        return getattr(obj, "authorization_state", None) is not None

    def get_protected(self, obj: User) -> bool:
        return obj.is_superuser or obj.is_staff or not self.get_managed(obj)

    def get_initial_activation_pending(self, obj: User) -> bool:
        state = getattr(obj, "authorization_state", None)
        return bool(state and state.initial_activation_pending)


def private_response(data, response_status=200):
    response = Response(data, status=response_status)
    response["Cache-Control"] = "private, no-store"
    return response


@sensitive_variables("kwargs", "http_request")
@transaction.atomic
def execute_service(http_request, service, **kwargs):
    _lock_administration()

    if not administrator_mfa_is_valid(http_request):
        raise PermissionDenied("Administrator session expired.")

    try:
        return service(**kwargs)
    except DjangoValidationError as error:
        raise ValidationError({"non_field_errors": error.messages}) from None


class AdministratorOverviewSerializer(serializers.Serializer):
    total_accounts = serializers.IntegerField(min_value=0)
    active_accounts = serializers.IntegerField(min_value=0)
    inactive_accounts = serializers.IntegerField(min_value=0)
    managed_accounts = serializers.IntegerField(min_value=0)
    system_administrators = serializers.IntegerField(min_value=0)


class ActivationResponseSerializer(serializers.Serializer):
    account_id = serializers.IntegerField(min_value=1)
    activation_token = serializers.CharField()
    expires_in_seconds = serializers.IntegerField(min_value=1)


class TemporaryPasswordResponseSerializer(serializers.Serializer):
    account_id = serializers.IntegerField(min_value=1)
    temporary_password = serializers.CharField()
    expires_in_seconds = serializers.IntegerField(min_value=1)


class AdministratorOverview(APIView):
    permission_classes = [AdministratorPermission]

    @extend_schema(responses=AdministratorOverviewSerializer)
    def get(self, request):
        require_capability(
            request,
            Capability.SECURITY_DASHBOARD_VIEW,
        )

        return private_response(
            {
                "total_accounts": User.objects.count(),
                "active_accounts": User.objects.filter(
                    is_active=True,
                ).count(),
                "inactive_accounts": User.objects.filter(
                    is_active=False,
                ).count(),
                "managed_accounts": AccountAuthorization.objects.count(),
                "system_administrators": (
                    AccountAuthorization.objects.filter(
                        role=Role.SYSTEM_ADMIN,
                        account__is_active=True,
                    ).count()
                ),
            }
        )


class AdministratorPagination(PageNumberPagination):
    page_size = 25


class AdministratorAccountViewSet(viewsets.GenericViewSet):
    permission_classes = [AdministratorPermission]
    serializer_class = AccountDirectorySerializer
    pagination_class = AdministratorPagination
    http_method_names = ["get", "post", "head", "options"]

    @extend_schema(request=EmptySerializer, responses=TemporaryPasswordResponseSerializer)
    @action(detail=True, methods=["post"], url_path="temporary-password")
    @sensitive_variables()
    def temporary_password(self, request, pk=None):
        from django.conf import settings

        EmptySerializer(data=request.data).is_valid(raise_exception=True)
        account_id = self.target_id(pk)
        password = execute_service(
            request,
            issue_temporary_password,
            request=request,
            account_id=account_id,
        )
        return private_response(
            {
                "account_id": account_id,
                "temporary_password": password,
                "expires_in_seconds": settings.TEMPORARY_PASSWORD_SECONDS,
            }
        )

    @extend_schema(
        request=ReactivationSerializer,
        responses=TemporaryPasswordResponseSerializer,
    )
    @action(detail=True, methods=["post"], url_path="reactivate")
    @sensitive_variables()
    def reactivate(self, request, pk=None):
        require_capability(
            request,
            Capability.ACCOUNT_RECOVER,
        )

        try:
            wait = consume(
                [
                    Budget("mfa_account", str(request.user.pk)),
                    Budget("mfa_ip", request.rate_limit_ip),
                ]
            )
        except LimiterUnavailable:
            return rejection()

        if wait:
            return rejection(wait)

        serializer = ReactivationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        account_id = self.target_id(pk, allow_self=True)

        try:
            password = execute_service(
                request,
                reactivate_account,
                request=request,
                account_id=account_id,
                **serializer.validated_data,
            )
        except ReactivationDenied as denial:
            # execute_service and the nested mutation transaction have rolled
            # back. Only this boundary writes the durable business denial.
            try:
                record_reactivation_denial(actor=request.user, denial=denial)
            except Exception:
                # No exception payload, request data, target ID or credentials.
                logger.error("Account reactivation denial audit unavailable.")
                return private_response({"detail": "Security auditing unavailable."}, 503)
            return private_response({"detail": str(denial.detail)}, 403)
        except MFAUnavailable:
            logger.error("Account reactivation authenticator unavailable.")
            return private_response(
                {"detail": "Authenticator verification unavailable."},
                503,
            )

        return private_response(
            {
                "account_id": account_id,
                "temporary_password": password,
                "expires_in_seconds": settings.TEMPORARY_PASSWORD_SECONDS,
            }
        )

    def get_queryset(self):
        return User.objects.select_related(
            "authorization_state",
        ).order_by("username", "pk")

    def account_response(self, user, response_status=200):
        current = self.get_queryset().get(pk=user.pk)

        return private_response(
            self.get_serializer(current).data,
            response_status,
        )

    def list(self, request):
        require_capability(
            request,
            Capability.SECURITY_DASHBOARD_VIEW,
        )

        queryset = self.get_queryset()
        search = request.query_params.get("search", "").strip()

        if len(search) > 150:
            raise ValidationError("Search is too long.")

        if search:
            queryset = queryset.filter(username__icontains=search)

        page = self.paginate_queryset(queryset)

        response = self.get_paginated_response(self.get_serializer(page, many=True).data)
        response["Cache-Control"] = "private, no-store"

        return response

    @extend_schema(
        request=ProvisionSerializer,
        responses={201: AccountDirectorySerializer},
    )
    def create(self, request):
        require_capability(request, Capability.ACCOUNT_CREATE)

        serializer = ProvisionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        user = execute_service(
            request,
            provision_account,
            actor=request.user,
            **serializer.validated_data,
        )

        return self.account_response(
            user,
            status.HTTP_201_CREATED,
        )

    def target_id(self, pk, *, allow_self=False):
        try:
            account_id = int(pk)
        except (ValueError, TypeError):
            raise ValidationError("Invalid account identifier.") from None

        if not 0 < account_id <= 9223372036854775807:
            raise ValidationError("Invalid account identifier.")

        if not allow_self and account_id == self.request.user.pk:
            raise PermissionDenied("You cannot modify your own access.")

        return account_id

    @extend_schema(
        request=RoleSerializer,
        responses=AccountDirectorySerializer,
    )
    @action(detail=True, methods=["post"], url_path="role")
    def assign_role(self, request, pk=None):
        require_capability(
            request,
            Capability.ACCOUNT_ASSIGN_ROLE,
        )

        serializer = RoleSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        user = execute_service(
            request,
            change_account_role,
            actor=request.user,
            account_id=self.target_id(pk),
            **serializer.validated_data,
        )

        return self.account_response(user)

    @extend_schema(
        request=EmptySerializer,
        responses=AccountDirectorySerializer,
    )
    @action(detail=True, methods=["post"])
    def deactivate(self, request, pk=None):
        require_capability(
            request,
            Capability.ACCOUNT_DEACTIVATE,
        )

        EmptySerializer(data=request.data).is_valid(
            raise_exception=True,
        )

        user = execute_service(
            request,
            deactivate_account,
            actor=request.user,
            account_id=self.target_id(pk),
        )

        return self.account_response(user)

    @extend_schema(
        request=EmptySerializer,
        responses=AccountDirectorySerializer,
    )
    @action(
        detail=True,
        methods=["post"],
        url_path="revoke-sessions",
    )
    def revoke_sessions(self, request, pk=None):
        require_capability(request, Capability.SESSION_REVOKE)

        EmptySerializer(data=request.data).is_valid(
            raise_exception=True,
        )

        user = execute_service(
            request,
            revoke_account_sessions,
            actor=request.user,
            account_id=self.target_id(pk),
        )

        return self.account_response(user)

    @extend_schema(
        request=EmptySerializer,
        responses=ActivationResponseSerializer,
    )
    @action(detail=True, methods=["post"])
    def activation(self, request, pk=None):
        require_capability(request, Capability.ACCOUNT_RECOVER)

        EmptySerializer(data=request.data).is_valid(
            raise_exception=True,
        )

        account_id = self.target_id(pk)

        token = execute_service(
            request,
            issue_activation,
            actor=request.user,
            account_id=account_id,
        )

        return private_response(
            {
                "account_id": account_id,
                "activation_token": token,
                "expires_in_seconds": 900,
            }
        )
