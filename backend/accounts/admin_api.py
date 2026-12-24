"""Dedicated administrator API; not registered for public access."""

import logging
import re
from uuid import UUID

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import BooleanField, Case, CharField, Exists, OuterRef, Q, Value, When
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables
from drf_spectacular.utils import (
    OpenApiExample,
    OpenApiParameter,
    extend_schema,
    extend_schema_field,
)
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from audit.services import record_event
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
)
from .admin_services import revoke_sessions_reviewed as execute_reviewed_revocation
from .administrator_identities import (
    administrator_credential_eligible,
    administrator_onboarding_status,
    create_administrator_identity,
    validate_administrator_creation,
)
from .administrator_onboarding_audit import (
    AdministratorOnboardingDenied,
    record_administrator_onboarding_denial,
)
from .api_authorization import require_capability
from .capabilities import Capability, Decision, Role, policy_decision
from .credentials import (
    issue_administrator_credentials,
    issue_temporary_password,
    reactivate_account,
    validate_reactivation_input,
)
from .grant_audit import (
    GrantDenied,
    record_grant_denial,
    record_resident_lookup,
)
from .grant_policy import (
    ASSIGNABLE_RECORD_RESOURCES,
    require_assignable_grant,
    require_grant_target_eligibility,
)
from .grant_services import change_individual_grant
from .initial_role_audit import InitialRoleDenied, record_initial_role_denial
from .mfa import MFAUnavailable
from .mfa_recovery import (
    MFARecoveryConflict,
    authorize_authenticator_recovery,
)
from .models import AccountAuthorization, AdministratorMFA, CapabilityGrant, User
from .principal_loader import load_principal, stored_grant_is_compatible
from .reactivation_audit import ReactivationDenied, record_reactivation_denial
from .session_security import administrator_mfa_is_valid
from .staff_identities import (
    MAX_REVISION,
    assign_initial_staff_role,
    create_staff_identity,
    validate_identity_text,
    validate_revision,
)

logger = logging.getLogger(__name__)

UNASSIGNED_RESPONSE_EXAMPLE = {
    "id": 42,
    "username": "synthetic.staff",
    "display_name": "Synthetic Staff",
    "role": None,
    "managed": True,
    "protected": False,
    "is_active": False,
    "authorization_revision": "1",
    "provisioning_origin": "staff_identity",
    "initial_activation_pending": False,
    "inactive_reason": None,
    "reactivation_eligible": False,
    "lifecycle_status": "unassigned",
    "initial_role_assignment_eligible": True,
    "initial_credential_eligible": False,
    "temporary_password_eligible": False,
    "date_joined": "2026-12-21T00:00:00Z",
    "last_login": None,
}

IDENTITY_REQUEST_SCHEMA = {
    "application/json": {
        "type": "object",
        "additionalProperties": False,
        "required": ["username", "display_name"],
        "properties": {
            "username": {"type": "string", "minLength": 1, "maxLength": 150},
            "display_name": {"type": "string", "minLength": 1, "maxLength": 150},
        },
    }
}
ROLE_REQUEST_SCHEMA = {
    "application/json": {
        "type": "object",
        "additionalProperties": False,
        "required": ["role", "expected_revision"],
        "properties": {
            "role": {
                "type": "string",
                "enum": ["barangay_admin", "barangay_staff", "health_worker"],
            },
            "expected_revision": {
                "type": "string",
                "pattern": "^[1-9][0-9]{0,18}$",
                "maxLength": 19,
                "description": "Canonical positive decimal string, at most 9223372036854775807.",
            },
        },
    }
}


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

    def to_internal_value(self, data):
        if isinstance(data, dict):
            try:
                for field in ("username", "display_name"):
                    if field in data:
                        validate_identity_text(data[field], username=field == "username")
            except DjangoValidationError as error:
                raise ValidationError({"non_field_errors": error.messages}) from None
        return super().to_internal_value(data)


class RoleSerializer(StrictInputSerializer):
    expected_revision = serializers.CharField(trim_whitespace=False)
    role = serializers.ChoiceField(
        choices=[
            Role.BARANGAY_ADMIN.value,
            Role.BARANGAY_STAFF.value,
            Role.HEALTH_WORKER.value,
        ]
    )

    def to_internal_value(self, data):
        if isinstance(data, dict) and "expected_revision" in data:
            try:
                validate_revision(data["expected_revision"])
            except DjangoValidationError as error:
                raise ValidationError({"expected_revision": error.messages}) from None
        return super().to_internal_value(data)


class EmptySerializer(StrictInputSerializer):
    pass


class AdministrationErrorSerializer(serializers.Serializer):
    detail = serializers.CharField()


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
    session_revocation_eligible = serializers.SerializerMethodField()

    @extend_schema_field(serializers.BooleanField())
    def get_session_revocation_eligible(self, obj):
        from .lifecycle import authenticated_access_allowed

        request = self.context.get("request")
        state = getattr(obj, "authorization_state", None)

        if (
            request is None
            or not request.user.is_authenticated
            or request.user.pk == obj.pk
            or state is None
            or obj.is_staff
            or obj.is_superuser
            or not authenticated_access_allowed(obj, state)
            or not obj.has_usable_password()
            or not 0 < state.revision < 9223372036854775807
            or obj.has_groups
            or obj.has_permissions
        ):
            return False

        return not AdministratorMFA.objects.filter(
            authorization=state,
            recovery_requested_at__isnull=False,
        ).exists()

    authenticator_recovery_eligible = serializers.SerializerMethodField()
    authenticator_recovery_pending = serializers.SerializerMethodField()

    @extend_schema_field(serializers.BooleanField())
    def get_authenticator_recovery_pending(self, obj):
        state = getattr(obj, "authorization_state", None)
        return bool(
            state is not None
            and state.role == Role.SYSTEM_ADMIN
            and AdministratorMFA.objects.filter(
                authorization=state,
                recovery_requested_at__isnull=False,
                confirmed_at__isnull=True,
                last_accepted_step__isnull=True,
            ).exists()
        )

    @extend_schema_field(serializers.BooleanField())
    def get_authenticator_recovery_eligible(self, obj):
        from .lifecycle import authenticated_access_allowed

        request = self.context.get("request")
        state = getattr(obj, "authorization_state", None)

        if (
            request is None
            or not request.user.is_authenticated
            or request.user.pk == obj.pk
            or state is None
            or state.role != Role.SYSTEM_ADMIN
            or not authenticated_access_allowed(obj, state)
            or not obj.has_usable_password()
            or obj.password_change_required
            or obj.is_staff
            or obj.is_superuser
            or obj.groups.exists()
            or obj.user_permissions.exists()
            or not 0 < state.revision < MAX_REVISION - 1
        ):
            return False

        return AdministratorMFA.objects.filter(
            authorization=state,
            recovery_requested_at__isnull=True,
            confirmed_at__isnull=False,
            last_accepted_step__isnull=False,
        ).exists()

    administrator_onboarding_status = serializers.SerializerMethodField()
    administrator_credential_eligible = serializers.SerializerMethodField()

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_administrator_onboarding_status(self, obj):
        state = getattr(obj, "authorization_state", None)
        return administrator_onboarding_status(obj, state)

    @extend_schema_field(serializers.BooleanField())
    def get_administrator_credential_eligible(self, obj):
        state = getattr(obj, "authorization_state", None)
        return bool(
            state is not None
            and state.role == Role.SYSTEM_ADMIN
            and administrator_credential_eligible(obj, state)
        )

    authorization_revision = serializers.CharField(
        source="authorization_state.revision", default=None, allow_null=True, read_only=True
    )
    provisioning_origin = serializers.CharField(
        source="authorization_state.provisioning_origin",
        default=None,
        allow_null=True,
        read_only=True,
    )
    lifecycle_status = serializers.CharField(read_only=True)
    initial_role_assignment_eligible = serializers.BooleanField(read_only=True)
    temporary_password_eligible = serializers.BooleanField(read_only=True)
    initial_credential_eligible = serializers.BooleanField(read_only=True)
    inactive_reason = serializers.SerializerMethodField()
    reactivation_eligible = serializers.SerializerMethodField()

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_inactive_reason(self, obj):
        state = getattr(obj, "authorization_state", None)
        return state.inactive_reason if state else None

    @extend_schema_field(serializers.BooleanField())
    def get_reactivation_eligible(self, obj):
        return obj.directory_reactivation_eligible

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
            "authorization_revision",
            "provisioning_origin",
            "lifecycle_status",
            "initial_role_assignment_eligible",
            "temporary_password_eligible",
            "initial_credential_eligible",
            "administrator_onboarding_status",
            "administrator_credential_eligible",
            "authenticator_recovery_eligible",
            "authenticator_recovery_pending",
            "session_revocation_eligible",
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


class AdministratorIdentitySerializer(serializers.Serializer):
    username = serializers.CharField(max_length=150)
    display_name = serializers.CharField(max_length=150)
    reason = serializers.CharField(min_length=10, max_length=500)
    code = serializers.RegexField(r"^[0-9]{6}$", write_only=True)

    @sensitive_variables()
    def to_internal_value(self, data):
        fields = {"username", "display_name", "reason", "code"}

        if not isinstance(data, dict) or set(data) != fields:
            raise ValidationError({"non_field_errors": ["Invalid administrator identity fields."]})

        try:
            username, display_name, reason = validate_administrator_creation(
                username=data["username"],
                display_name=data["display_name"],
                reason=data["reason"],
                code=data["code"],
            )
        except DjangoValidationError as error:
            raise ValidationError({"non_field_errors": error.messages}) from None

        return {
            "username": username,
            "display_name": display_name,
            "reason": reason,
            "code": data["code"],
        }


class AdministratorCredentialsSerializer(serializers.Serializer):
    reason = serializers.CharField(min_length=10, max_length=500)
    code = serializers.RegexField(r"^[0-9]{6}$", write_only=True)
    expected_revision = serializers.CharField(max_length=19)

    @sensitive_variables()
    def to_internal_value(self, data):
        if not isinstance(data, dict) or set(data) != {"reason", "code", "expected_revision"}:
            raise ValidationError(
                {"non_field_errors": ["Invalid administrator credential fields."]}
            )

        try:
            reason = validate_reactivation_input(
                reason=data["reason"],
                code=data["code"],
                review_confirmed=True,
            )
            validate_revision(data["expected_revision"])
        except DjangoValidationError as error:
            raise ValidationError({"non_field_errors": error.messages}) from None

        return {
            "reason": reason,
            "code": data["code"],
            "expected_revision": data["expected_revision"],
        }


class RoleCapabilitySerializer(serializers.Serializer):
    capability = serializers.ChoiceField(choices=[item.value for item in Capability])
    decision = serializers.ChoiceField(choices=[item.value for item in Decision])


class RolePolicySerializer(serializers.Serializer):
    role = serializers.ChoiceField(choices=[item.value for item in Role])
    capabilities = RoleCapabilitySerializer(many=True)


class RolePolicyResponseSerializer(serializers.Serializer):
    roles = RolePolicySerializer(many=True)


class IndividualGrantSerializer(serializers.Serializer):
    capability = serializers.CharField()
    resource = serializers.CharField(allow_blank=True)
    record_id = serializers.UUIDField(allow_null=True)
    scope = serializers.ChoiceField(choices=["global", "record"])
    policy_compatible = serializers.BooleanField()


class AssignableCapabilitySerializer(serializers.Serializer):
    capability = serializers.CharField()
    resources = serializers.ListField(child=serializers.CharField())


class IndividualPermissionsSerializer(serializers.Serializer):
    account_id = serializers.IntegerField()
    username = serializers.CharField()
    display_name = serializers.CharField()
    role = serializers.ChoiceField(
        choices=[item.value for item in Role],
        allow_null=True,
    )
    authorization_revision = serializers.CharField(allow_null=True)
    managed = serializers.BooleanField()
    protected = serializers.BooleanField()
    is_active = serializers.BooleanField()
    password_change_required = serializers.BooleanField()
    policy_available = serializers.BooleanField()
    grants_require_review = serializers.BooleanField()
    capabilities = RoleCapabilitySerializer(many=True)
    grants = IndividualGrantSerializer(many=True)
    permission_editing_eligible = serializers.BooleanField()
    assignable_capabilities = AssignableCapabilitySerializer(many=True)


class ResidentPermissionLookupSerializer(StrictInputSerializer):
    reference = serializers.CharField(max_length=20)
    expected_revision = serializers.CharField(max_length=19)

    def to_internal_value(self, data):
        if not isinstance(data, dict) or set(data) != set(self.fields):
            raise ValidationError("Invalid resident lookup fields.")

        reference = data["reference"]

        if type(reference) is not str or len(reference) > 20:
            raise ValidationError("Invalid resident reference.")

        reference = reference.strip().upper()

        if re.fullmatch(r"RES-[0-9A-F]{10}", reference) is None:
            raise ValidationError("Invalid resident reference.")

        try:
            validate_revision(data["expected_revision"])
        except DjangoValidationError:
            raise ValidationError("Invalid account revision.") from None

        return {
            "reference": reference,
            "expected_revision": data["expected_revision"],
        }


class ResidentPermissionLookupResponseSerializer(serializers.Serializer):
    account_id = serializers.IntegerField()
    authorization_revision = serializers.CharField()
    capability = serializers.CharField()
    resource = serializers.CharField()
    record_id = serializers.UUIDField()
    reference = serializers.CharField()
    display_name = serializers.CharField()


class PermissionChangeSerializer(StrictInputSerializer):
    capability = serializers.CharField(max_length=64)
    resource = serializers.CharField(max_length=64, allow_blank=True)
    record_id = serializers.UUIDField(allow_null=True)
    expected_revision = serializers.CharField(max_length=19)
    reason = serializers.CharField(min_length=10, max_length=500)
    code = serializers.RegexField(r"^[0-9]{6}$", write_only=True)
    review_confirmed = serializers.BooleanField()

    @sensitive_variables()
    def to_internal_value(self, data):
        if not isinstance(data, dict) or set(data) != set(self.fields):
            raise ValidationError("Invalid permission request fields.")

        capability = data["capability"]
        resource = data["resource"]
        raw_record_id = data["record_id"]

        if (
            type(capability) is not str
            or not capability
            or len(capability) > 64
            or type(resource) is not str
            or len(resource) > 64
        ):
            raise ValidationError("Invalid permission scope.")

        record_id = None

        if raw_record_id is not None:
            if type(raw_record_id) is not str:
                raise ValidationError("Invalid record identifier.")

            try:
                record_id = UUID(raw_record_id)
            except ValueError:
                raise ValidationError("Invalid record identifier.") from None

            if str(record_id) != raw_record_id:
                raise ValidationError("Invalid record identifier.")

        if (record_id is None and resource != "") or (record_id is not None and not resource):
            raise ValidationError("Invalid permission scope.")

        try:
            reason = validate_reactivation_input(
                reason=data["reason"],
                code=data["code"],
                review_confirmed=data["review_confirmed"],
            )
            validate_revision(data["expected_revision"])
        except DjangoValidationError as error:
            raise ValidationError({"non_field_errors": error.messages}) from None

        return {
            "capability": capability,
            "resource": resource,
            "record_id": record_id,
            "expected_revision": data["expected_revision"],
            "reason": reason,
            "code": data["code"],
            "review_confirmed": True,
        }


class PermissionChangeResponseSerializer(serializers.Serializer):
    account_id = serializers.IntegerField()
    authorization_revision = serializers.CharField()
    operation = serializers.ChoiceField(choices=["grant", "revoke"])
    capability = serializers.CharField()
    resource = serializers.CharField(allow_blank=True)
    record_id = serializers.UUIDField(allow_null=True)


class AdministratorPagination(PageNumberPagination):
    page_size = 25


class MFARecoveryRequestSerializer(serializers.Serializer):
    reason = serializers.CharField(
        min_length=10,
        max_length=500,
    )
    code = serializers.CharField(
        min_length=6,
        max_length=6,
        write_only=True,
    )
    expected_revision = serializers.CharField(max_length=19)
    review_confirmed = serializers.BooleanField()

    def to_internal_value(self, data):
        if (
            not isinstance(data, dict)
            or set(data)
            != {
                "reason",
                "code",
                "expected_revision",
                "review_confirmed",
            }
            or type(data["reason"]) is not str
            or type(data["code"]) is not str
            or type(data["expected_revision"]) is not str
            or data["review_confirmed"] is not True
        ):
            raise ValidationError("Invalid recovery request.")

        return super().to_internal_value(data)

    def validate(self, attrs):
        from .credentials import validate_reactivation_input
        from .staff_identities import validate_revision

        try:
            attrs["reason"] = validate_reactivation_input(
                reason=attrs["reason"],
                code=attrs["code"],
                review_confirmed=attrs["review_confirmed"],
            )
            validate_revision(attrs["expected_revision"])
        except DjangoValidationError:
            raise ValidationError("Invalid recovery request.") from None

        return attrs


class MFARecoveryResponseSerializer(serializers.Serializer):
    account_id = serializers.IntegerField()
    authorization_revision = serializers.CharField()
    recovery_pending = serializers.BooleanField()


class SessionRevocationResponseSerializer(serializers.Serializer):
    account_id = serializers.IntegerField()
    authorization_revision = serializers.CharField()
    sessions_revoked = serializers.BooleanField()


class SecurityEventSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    occurred_at = serializers.DateTimeField()
    action = serializers.CharField()
    label = serializers.CharField()
    category = serializers.CharField()
    outcome = serializers.CharField()
    actor_username = serializers.CharField(allow_null=True)


class SecurityEventPageSerializer(serializers.Serializer):
    page = serializers.IntegerField()
    page_size = serializers.IntegerField()
    has_previous = serializers.BooleanField()
    has_next = serializers.BooleanField()
    results = SecurityEventSerializer(many=True)


class AdministratorAccountViewSet(viewsets.GenericViewSet):
    permission_classes = [AdministratorPermission]
    serializer_class = AccountDirectorySerializer
    pagination_class = AdministratorPagination
    http_method_names = ["get", "post", "head", "options"]

    @extend_schema(responses=RolePolicyResponseSerializer)
    @action(detail=False, methods=["get"], url_path="role-policies")
    def role_policies(self, request):
        """Return the defined role policy, not effective account access."""
        require_capability(
            request,
            Capability.SECURITY_DASHBOARD_VIEW,
        )

        return private_response(
            {
                "roles": [
                    {
                        "role": role.value,
                        "capabilities": [
                            {
                                "capability": capability.value,
                                "decision": policy_decision(role, capability).value,
                            }
                            for capability in Capability
                        ],
                    }
                    for role in Role
                ]
            }
        )

    @extend_schema(
        request=AdministratorCredentialsSerializer,
        responses={
            200: TemporaryPasswordResponseSerializer,
            400: AdministrationErrorSerializer,
            401: AdministrationErrorSerializer,
            403: AdministrationErrorSerializer,
            409: AdministrationErrorSerializer,
            429: AdministrationErrorSerializer,
            503: AdministrationErrorSerializer,
        },
    )
    @action(
        detail=True,
        methods=["post"],
        url_path="administrator-credentials",
    )
    @sensitive_variables()
    def administrator_credentials(self, request, pk=None):
        require_capability(request, Capability.ACCOUNT_RECOVER)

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

        serializer = AdministratorCredentialsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        account_id = self.target_id(pk, allow_self=True)

        try:
            password = execute_service(
                request,
                issue_administrator_credentials,
                request=request,
                account_id=account_id,
                **serializer.validated_data,
            )
        except AdministratorOnboardingDenied as denial:
            # Mutation transaction has exited and rolled back.
            try:
                record_administrator_onboarding_denial(
                    actor=request.user,
                    denial=denial,
                    operation="credentials",
                )
            except Exception:
                logger.error("Administrator onboarding denial audit unavailable.")
                return private_response(
                    {"detail": "Security auditing unavailable."},
                    503,
                )

            return private_response(
                {"detail": str(denial.detail)},
                denial.status_code,
            )
        except MFAUnavailable:
            logger.error("Administrator credential authenticator unavailable.")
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

    @extend_schema(responses=IndividualPermissionsSerializer)
    @action(detail=True, methods=["get"], url_path="permissions")
    @transaction.atomic
    def permissions(self, request, pk=None):
        """Inspect stored permissions without changing account access."""
        _lock_administration()

        if not administrator_mfa_is_valid(request):
            raise PermissionDenied("Administrator session expired.")

        require_capability(request, Capability.SECURITY_MANAGE)

        account_id = self.target_id(pk, allow_self=True)
        user = User.objects.select_related("authorization_state").filter(pk=account_id).first()

        if user is None:
            from rest_framework.exceptions import NotFound

            raise NotFound("Account unavailable.")

        state = getattr(user, "authorization_state", None)
        role = None
        grants = []

        if state is not None:
            try:
                role = Role(state.role)
            except (TypeError, ValueError):
                role = None

            for grant in state.capability_grants.order_by(
                "capability", "resource", "record_id", "pk"
            ):
                compatible = stored_grant_is_compatible(role, grant)

                grants.append(
                    {
                        "capability": grant.capability,
                        "resource": grant.resource,
                        "record_id": (
                            str(grant.record_id) if grant.record_id is not None else None
                        ),
                        "scope": ("global" if grant.record_id is None else "record"),
                        "policy_compatible": compatible,
                    }
                )

        editing_eligible = False
        assignable_capabilities = []

        try:
            eligible_role = require_grant_target_eligibility(
                actor_id=request.user.pk,
                user=user,
                state=state,
            )
        except PermissionDenied:
            pass
        else:
            editing_eligible = (
                not AdministratorMFA.objects.filter(authorization=state).exists()
                and 0 < state.revision < 9223372036854775807
            )

            if editing_eligible and not any(not grant["policy_compatible"] for grant in grants):
                for capability, resources in sorted(
                    ASSIGNABLE_RECORD_RESOURCES.items(),
                    key=lambda item: item[0].value,
                ):
                    if policy_decision(eligible_role, capability).value != "restricted":
                        continue

                    if any(
                        grant["capability"] == capability.value and grant["record_id"] is None
                        for grant in grants
                    ):
                        continue

                    assignable_capabilities.append(
                        {
                            "capability": capability.value,
                            "resources": sorted(resources),
                        }
                    )

        return private_response(
            {
                "permission_editing_eligible": editing_eligible,
                "assignable_capabilities": assignable_capabilities,
                "account_id": user.pk,
                "username": user.username,
                "display_name": user.get_full_name().strip() or user.username,
                "role": role.value if role is not None else None,
                "authorization_revision": (str(state.revision) if state is not None else None),
                "managed": state is not None,
                "protected": (
                    user.is_staff
                    or user.is_superuser
                    or state is None
                    or role is None
                    or role == Role.SYSTEM_ADMIN
                    or user.pk == request.user.pk
                    or user.groups.exists()
                    or user.user_permissions.exists()
                    or (
                        state is not None
                        and AdministratorMFA.objects.filter(authorization=state).exists()
                    )
                ),
                "is_active": user.is_active,
                "password_change_required": user.password_change_required,
                "policy_available": role is not None,
                "grants_require_review": (
                    any(not grant["policy_compatible"] for grant in grants)
                    or (state is not None and state.role is not None and role is None)
                ),
                "capabilities": [
                    {
                        "capability": capability.value,
                        "decision": policy_decision(role, capability).value,
                    }
                    for capability in Capability
                ]
                if role is not None
                else [],
                "grants": grants,
            }
        )

    @extend_schema(
        request=ResidentPermissionLookupSerializer,
        responses={
            200: ResidentPermissionLookupResponseSerializer,
            400: AdministrationErrorSerializer,
            401: AdministrationErrorSerializer,
            403: AdministrationErrorSerializer,
            404: AdministrationErrorSerializer,
            409: AdministrationErrorSerializer,
            429: AdministrationErrorSerializer,
            503: AdministrationErrorSerializer,
        },
    )
    @action(
        detail=True,
        methods=["post"],
        url_path="permissions/resident-lookup",
    )
    @sensitive_variables()
    def resident_permission_lookup(self, request, pk=None):
        """Resolve one resident for a supported permission assignment."""
        require_capability(request, Capability.SECURITY_MANAGE)

        try:
            wait = consume(
                [
                    Budget("mfa_account", str(request.user.pk)),
                    Budget("mfa_ip", request.rate_limit_ip),
                ]
            )
        except LimiterUnavailable:
            response = rejection()
            response["Cache-Control"] = "private, no-store"
            return response

        if wait:
            response = rejection(wait)
            response["Cache-Control"] = "private, no-store"
            return response

        serializer = ResidentPermissionLookupSerializer(data=request.data)

        if not serializer.is_valid():
            response = private_response(
                {"detail": "Invalid resident lookup request."},
                400,
            )
        else:
            response = self._resolve_permission_resident(
                request,
                self.target_id(pk, allow_self=True),
                serializer.validated_data,
            )

        try:
            record_resident_lookup(
                actor=request.user,
                status_code=response.status_code,
            )
        except Exception:
            logger.error("Resident permission lookup audit unavailable.")
            return private_response(
                {"detail": "Security auditing unavailable."},
                503,
            )

        return response

    @transaction.atomic
    @sensitive_variables()
    def _resolve_permission_resident(self, request, account_id, data):
        from profiling.models import Resident

        _lock_administration()

        if not administrator_mfa_is_valid(request):
            return private_response(
                {"detail": "Administrator session expired."},
                403,
            )

        require_capability(request, Capability.SECURITY_MANAGE)

        user = (
            User.objects.select_for_update()
            .filter(
                pk=account_id,
            )
            .first()
        )

        unavailable = {"detail": "Resident lookup is unavailable."}

        if user is None:
            return private_response(unavailable, 403)

        state = (
            AccountAuthorization.objects.select_for_update()
            .filter(
                account_id=account_id,
            )
            .first()
        )

        try:
            role = require_grant_target_eligibility(
                actor_id=request.user.pk,
                user=user,
                state=state,
            )
        except PermissionDenied:
            return private_response(unavailable, 403)

        if AdministratorMFA.objects.filter(authorization=state).exists():
            return private_response(unavailable, 403)

        if not 0 < state.revision < MAX_REVISION:
            return private_response(unavailable, 403)

        if str(state.revision) != data["expected_revision"]:
            return private_response(
                {"detail": "Permission state changed. Refresh and review."},
                409,
            )

        capability = Capability.RESIDENT_VIEW

        if policy_decision(
            role, capability
        ) != Decision.RESTRICTED or "resident" not in ASSIGNABLE_RECORD_RESOURCES.get(
            capability, frozenset()
        ):
            return private_response(unavailable, 403)

        grants = list(state.capability_grants.select_for_update().order_by("pk"))

        if any(not stored_grant_is_compatible(role, row) for row in grants):
            return private_response(unavailable, 403)

        if any(row.capability == capability.value and row.record_id is None for row in grants):
            return private_response(unavailable, 403)

        resident = (
            Resident.objects.filter(
                reference=data["reference"],
                is_archived=False,
            )
            .only(
                "id",
                "reference",
                "given_name",
                "middle_name",
                "family_name",
                "suffix",
            )
            .first()
        )

        if resident is None:
            return private_response(
                {"detail": "Resident reference unavailable."},
                404,
            )

        try:
            require_assignable_grant(
                role=role,
                capability=capability,
                resource="resident",
                record_id=resident.pk,
            )
        except PermissionDenied:
            return private_response(unavailable, 403)

        if any(
            row.capability == capability.value
            and row.resource == "resident"
            and row.record_id == resident.pk
            for row in grants
        ):
            return private_response(
                {"detail": "This permission is already assigned."},
                409,
            )

        return private_response(
            {
                "account_id": account_id,
                "authorization_revision": str(state.revision),
                "capability": capability.value,
                "resource": "resident",
                "record_id": str(resident.pk),
                "reference": resident.reference,
                "display_name": resident.display_name,
            }
        )

    @sensitive_variables()
    def _permission_change(self, request, pk, operation):
        require_capability(request, Capability.SECURITY_MANAGE)

        try:
            wait = consume(
                [
                    Budget("mfa_account", str(request.user.pk)),
                    Budget("mfa_ip", request.rate_limit_ip),
                ]
            )
        except LimiterUnavailable:
            response = rejection()
            response["Cache-Control"] = "private, no-store"
            return response

        if wait:
            response = rejection(wait)
            response["Cache-Control"] = "private, no-store"
            return response

        serializer = PermissionChangeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        account_id = self.target_id(pk, allow_self=True)

        try:
            result = execute_service(
                request,
                change_individual_grant,
                request=request,
                account_id=account_id,
                operation=operation,
                **serializer.validated_data,
            )
        except GrantDenied as denial:
            try:
                record_grant_denial(
                    actor=request.user,
                    denial=denial,
                    operation=operation,
                )
            except Exception:
                logger.error("Permission change denial audit unavailable.")
                return private_response(
                    {"detail": "Security auditing unavailable."},
                    503,
                )

            return private_response(
                {"detail": str(denial.detail)},
                denial.status_code,
            )

        except MFAUnavailable:
            logger.error("Permission change authenticator unavailable.")
            return private_response(
                {"detail": "Authenticator verification unavailable."},
                503,
            )

        return private_response(result)

    @extend_schema(
        request=PermissionChangeSerializer,
        responses={
            200: PermissionChangeResponseSerializer,
            400: AdministrationErrorSerializer,
            401: AdministrationErrorSerializer,
            403: AdministrationErrorSerializer,
            409: AdministrationErrorSerializer,
            429: AdministrationErrorSerializer,
            503: AdministrationErrorSerializer,
        },
    )
    @action(detail=True, methods=["post"], url_path="permissions/grant")
    @sensitive_variables()
    def grant_permission(self, request, pk=None):
        return self._permission_change(request, pk, "grant")

    @extend_schema(
        request=PermissionChangeSerializer,
        responses={
            200: PermissionChangeResponseSerializer,
            400: AdministrationErrorSerializer,
            401: AdministrationErrorSerializer,
            403: AdministrationErrorSerializer,
            409: AdministrationErrorSerializer,
            429: AdministrationErrorSerializer,
            503: AdministrationErrorSerializer,
        },
    )
    @action(detail=True, methods=["post"], url_path="permissions/revoke")
    @sensitive_variables()
    def revoke_permission(self, request, pk=None):
        return self._permission_change(request, pk, "revoke")

    def get_queryset(self):
        roles = [Role.BARANGAY_ADMIN, Role.BARANGAY_STAFF, Role.HEALTH_WORKER]
        state = "authorization_state__"
        assigned = Q(**{state + "role__in": roles})
        unclassified = Q(
            **{state + "inactive_reason__isnull": True, state + "inactive_since__isnull": True}
        )
        clean = Q(
            is_staff=False,
            is_superuser=False,
            has_groups=False,
            has_permissions=False,
            has_mfa=False,
        )
        unassigned = (
            clean
            & Q(
                authorization_state__provisioning_origin="staff_identity",
                authorization_state__role__isnull=True,
                is_active=False,
                password__startswith="!",
                password_change_required=False,
                temporary_password_issued_at__isnull=True,
                temporary_password_expires_at__isnull=True,
                password_changed_at__isnull=True,
                authorization_state__initial_activation_pending=False,
                has_grants=False,
            )
            & unclassified
        )
        pending = (
            assigned
            & unclassified
            & Q(
                is_active=False,
                authorization_state__initial_activation_pending=True,
                password__startswith="!",
                password_change_required=False,
            )
        )
        active = (
            assigned
            & unclassified
            & Q(
                is_active=True,
                authorization_state__initial_activation_pending=False,
            )
        )
        classified = Q(
            authorization_state__inactive_reason__in=["deactivated", "role_changed"],
            authorization_state__inactive_since__isnull=False,
        ) | Q(
            authorization_state__inactive_reason="review_required",
            authorization_state__inactive_since__isnull=True,
        )
        reactivation = (
            clean
            & assigned
            & classified
            & Q(is_active=False, authorization_state__initial_activation_pending=False)
        )
        administrator_recovery = (
            Q(
                authorization_state__role=Role.SYSTEM_ADMIN,
                authorization_state__initial_activation_pending=False,
                is_active=True,
                is_staff=False,
                is_superuser=False,
                has_groups=False,
                has_permissions=False,
                has_confirmed_mfa=True,
            )
            & unclassified
        )
        administrator_recovery &= ~Q(
            authorization_state__provisioning_origin="administrator_identity",
            password_changed_at__isnull=True,
        )
        # Correlated EXISTS keeps filtering/counting/pagination in SQL with no per-row queries.
        query = (
            User.objects.select_related("authorization_state")
            .annotate(
                has_groups=Exists(User.groups.through.objects.filter(user_id=OuterRef("pk"))),
                has_permissions=Exists(
                    User.user_permissions.through.objects.filter(user_id=OuterRef("pk"))
                ),
                has_mfa=Exists(
                    AdministratorMFA.objects.filter(authorization__account_id=OuterRef("pk"))
                ),
                has_confirmed_mfa=Exists(
                    AdministratorMFA.objects.filter(
                        authorization__account_id=OuterRef("pk"), confirmed_at__isnull=False
                    )
                ),
                has_grants=Exists(
                    CapabilityGrant.objects.filter(authorization__account_id=OuterRef("pk"))
                ),
            )
            .annotate(
                initial_role_assignment_eligible=Case(
                    When(unassigned, then=Value(True)),
                    default=Value(False),
                    output_field=BooleanField(),
                ),
                temporary_password_eligible=Case(
                    When((clean & (pending | active)) | administrator_recovery, then=Value(True)),
                    default=Value(False),
                    output_field=BooleanField(),
                ),
                initial_credential_eligible=Case(
                    When(
                        clean
                        & pending
                        & Q(
                            authorization_state__provisioning_origin="staff_identity",
                            password_changed_at__isnull=True,
                        ),
                        then=Value(True),
                    ),
                    default=Value(False),
                    output_field=BooleanField(),
                ),
                directory_reactivation_eligible=Case(
                    When(reactivation, then=Value(True)),
                    default=Value(False),
                    output_field=BooleanField(),
                ),
                lifecycle_status=Case(
                    When(authorization_state__isnull=True, then=Value("legacy")),
                    When(
                        authorization_state__role=Role.SYSTEM_ADMIN,
                        then=Value("system_administrator"),
                    ),
                    When(unassigned, then=Value("unassigned")),
                    When(
                        clean
                        & pending
                        & Q(
                            authorization_state__provisioning_origin="staff_identity",
                            password_changed_at__isnull=True,
                        ),
                        then=Value("initial_credentials_pending"),
                    ),
                    When(clean & pending, then=Value("recovery_pending")),
                    When(
                        clean
                        & active
                        & Q(
                            password_change_required=True,
                            temporary_password_expires_at__lte=timezone.now(),
                        ),
                        then=Value("temporary_expired"),
                    ),
                    When(
                        clean
                        & active
                        & Q(
                            password_change_required=True,
                            temporary_password_issued_at__isnull=False,
                            temporary_password_expires_at__gt=timezone.now(),
                        ),
                        then=Value("password_change_required"),
                    ),
                    When(
                        clean
                        & active
                        & Q(password_change_required=False, password_changed_at__isnull=False),
                        then=Value("active"),
                    ),
                    When(
                        reactivation & Q(authorization_state__inactive_reason="deactivated"),
                        then=Value("deactivated"),
                    ),
                    When(
                        reactivation & Q(authorization_state__inactive_reason="role_changed"),
                        then=Value("role_changed"),
                    ),
                    default=Value("review_required"),
                    output_field=CharField(),
                ),
            )
        )
        return query.order_by("username", "pk")

    def account_response(self, user, response_status=200):
        current = self.get_queryset().get(pk=user.pk)

        return private_response(
            self.get_serializer(current).data,
            response_status,
        )

    @extend_schema(
        parameters=[
            OpenApiParameter(
                "search", str, description="Username or display name; at most 150 characters."
            ),
            OpenApiParameter(
                "role",
                str,
                enum=[role.value for role in Role] + ["unassigned"],
                description="Assigned role, or unassigned managed identities only.",
            ),
            OpenApiParameter(
                "status",
                str,
                enum=[
                    "legacy",
                    "system_administrator",
                    "unassigned",
                    "initial_credentials_pending",
                    "recovery_pending",
                    "temporary_expired",
                    "password_change_required",
                    "active",
                    "deactivated",
                    "role_changed",
                    "review_required",
                ],
            ),
        ]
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
            queryset = queryset.filter(
                Q(username__icontains=search)
                | Q(first_name__icontains=search)
                | Q(last_name__icontains=search)
            )
        role = request.query_params.get("role", "")
        if role:
            if role == "unassigned":
                queryset = queryset.filter(
                    authorization_state__provisioning_origin="staff_identity",
                    authorization_state__role__isnull=True,
                )
            elif role in [item.value for item in Role]:
                queryset = queryset.filter(authorization_state__role=role)
            else:
                raise ValidationError("Invalid role filter.")
        lifecycle = request.query_params.get("status", "")
        if lifecycle:
            if lifecycle not in {
                "legacy",
                "system_administrator",
                "unassigned",
                "initial_credentials_pending",
                "recovery_pending",
                "temporary_expired",
                "password_change_required",
                "active",
                "deactivated",
                "role_changed",
                "review_required",
            }:
                raise ValidationError("Invalid status filter.")
            queryset = queryset.filter(lifecycle_status=lifecycle)

        page = self.paginate_queryset(queryset)

        response = self.get_paginated_response(self.get_serializer(page, many=True).data)
        response["Cache-Control"] = "private, no-store"

        return response

    @extend_schema(
        request=IDENTITY_REQUEST_SCHEMA,
        examples=[
            OpenApiExample(
                "Unassigned staff identity",
                value=UNASSIGNED_RESPONSE_EXAMPLE,
                response_only=True,
                status_codes=["201"],
            )
        ],
        responses={
            201: AccountDirectorySerializer,
            400: AdministrationErrorSerializer,
            401: AdministrationErrorSerializer,
            403: AdministrationErrorSerializer,
        },
    )
    def create(self, request):
        require_capability(request, Capability.ACCOUNT_CREATE)

        serializer = ProvisionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        user = execute_service(
            request,
            create_staff_identity,
            actor=request.user,
            **serializer.validated_data,
        )

        return self.account_response(
            user,
            status.HTTP_201_CREATED,
        )

    @extend_schema(
        request=AdministratorIdentitySerializer,
        responses={
            201: AccountDirectorySerializer,
            400: AdministrationErrorSerializer,
            401: AdministrationErrorSerializer,
            403: AdministrationErrorSerializer,
            429: AdministrationErrorSerializer,
            503: AdministrationErrorSerializer,
        },
    )
    @action(
        detail=False,
        methods=["post"],
        url_path="administrator-identity",
    )
    @sensitive_variables()
    def administrator_identity(self, request):
        require_capability(request, Capability.ACCOUNT_CREATE)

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

        serializer = AdministratorIdentitySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        try:
            user = execute_service(
                request,
                create_administrator_identity,
                request=request,
                **serializer.validated_data,
            )
        except AdministratorOnboardingDenied as denial:
            # Mutation transaction has exited and rolled back.
            try:
                record_administrator_onboarding_denial(
                    actor=request.user,
                    denial=denial,
                    operation="identity",
                )
            except Exception:
                logger.error("Administrator onboarding denial audit unavailable.")
                return private_response(
                    {"detail": "Security auditing unavailable."},
                    503,
                )

            return private_response(
                {"detail": str(denial.detail)},
                denial.status_code,
            )
        except MFAUnavailable:
            logger.error("Administrator provisioning authenticator unavailable.")
            return private_response(
                {"detail": "Authenticator verification unavailable."},
                503,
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
        request=ROLE_REQUEST_SCHEMA,
        examples=[
            OpenApiExample(
                "Role assigned; no password issued",
                value={
                    **UNASSIGNED_RESPONSE_EXAMPLE,
                    "role": "barangay_staff",
                    "authorization_revision": "2",
                    "initial_activation_pending": True,
                    "lifecycle_status": "initial_credentials_pending",
                    "initial_role_assignment_eligible": False,
                    "initial_credential_eligible": True,
                    "temporary_password_eligible": True,
                },
                response_only=True,
                status_codes=["200"],
            )
        ],
        responses={
            200: AccountDirectorySerializer,
            400: AdministrationErrorSerializer,
            401: AdministrationErrorSerializer,
            403: AdministrationErrorSerializer,
            409: AdministrationErrorSerializer,
            503: AdministrationErrorSerializer,
        },
    )
    @action(detail=True, methods=["post"], url_path="initial-role")
    def initial_role(self, request, pk=None):
        require_capability(request, Capability.ACCOUNT_ASSIGN_ROLE)
        serializer = RoleSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            user = execute_service(
                request,
                assign_initial_staff_role,
                actor=request.user,
                account_id=self.target_id(pk, allow_self=True),
                **serializer.validated_data,
            )
        except InitialRoleDenied as denial:
            try:
                record_initial_role_denial(actor=request.user, denial=denial)
            except Exception:
                logger.error("Initial role denial audit unavailable.")
                return private_response({"detail": "Security auditing unavailable."}, 503)
            return private_response({"detail": str(denial.detail)}, denial.status_code)
        return self.account_response(user)

    @extend_schema(
        request=ROLE_REQUEST_SCHEMA,
        responses={
            200: AccountDirectorySerializer,
            400: AdministrationErrorSerializer,
            401: AdministrationErrorSerializer,
            403: AdministrationErrorSerializer,
            409: AdministrationErrorSerializer,
        },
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

    @extend_schema(
        request=MFARecoveryRequestSerializer,
        responses={
            200: MFARecoveryResponseSerializer,
            400: AdministrationErrorSerializer,
            401: AdministrationErrorSerializer,
            403: AdministrationErrorSerializer,
            409: AdministrationErrorSerializer,
            429: AdministrationErrorSerializer,
            503: AdministrationErrorSerializer,
        },
    )
    @action(
        detail=True,
        methods=["post"],
        url_path="authenticator-recovery",
    )
    @sensitive_variables()
    def authorize_mfa_recovery(self, request, pk=None):
        require_capability(request, Capability.SECURITY_MANAGE)

        def denied(status_code, outcome):
            try:
                record_event(
                    action="accounts.admin.mfa_recovery_denied",
                    actor=request.user,
                    target=request.user,
                    metadata={
                        "outcome": outcome,
                        "status_code": status_code,
                        "target_attribution": "issuer",
                    },
                )
            except Exception:
                logger.error("MFA recovery denial audit unavailable.")
                return private_response(
                    {"detail": "Security auditing unavailable."},
                    503,
                )

            return private_response(
                {"detail": "Authenticator recovery could not be authorized."},
                status_code,
            )

        try:
            wait = consume(
                [
                    Budget("mfa_account", str(request.user.pk)),
                    Budget("mfa_ip", request.rate_limit_ip),
                ]
            )
        except LimiterUnavailable:
            response = rejection()
            response["Cache-Control"] = "private, no-store"
            return response

        if wait:
            response = rejection(wait)
            response["Cache-Control"] = "private, no-store"
            return response

        serializer = MFARecoveryRequestSerializer(data=request.data)

        if not serializer.is_valid():
            return denied(400, "invalid_request")

        try:
            account_id = self.target_id(pk, allow_self=True)

            result = execute_service(
                request,
                authorize_authenticator_recovery,
                request=request,
                account_id=account_id,
                **serializer.validated_data,
            )
        except MFARecoveryConflict:
            return denied(409, "state_conflict")
        except PermissionDenied:
            return denied(403, "authorization_rejected")
        except ValidationError:
            return denied(400, "invalid_request")
        except MFAUnavailable:
            return denied(503, "authenticator_unavailable")

        return private_response(result)

    @extend_schema(
        request=MFARecoveryRequestSerializer,
        responses={
            200: SessionRevocationResponseSerializer,
            400: AdministrationErrorSerializer,
            401: AdministrationErrorSerializer,
            403: AdministrationErrorSerializer,
            409: AdministrationErrorSerializer,
            429: AdministrationErrorSerializer,
            503: AdministrationErrorSerializer,
        },
    )
    @action(
        detail=True,
        methods=["post"],
        url_path="revoke-sessions-reviewed",
    )
    @sensitive_variables()
    def revoke_sessions_reviewed(self, request, pk=None):
        require_capability(request, Capability.SESSION_REVOKE)

        def denied(status_code, outcome):
            try:
                record_event(
                    action="accounts.admin.sessions_revoke_denied",
                    actor=request.user,
                    target=request.user,
                    metadata={
                        "outcome": outcome,
                        "status_code": status_code,
                        "target_attribution": "issuer",
                    },
                )
            except Exception:
                logger.error("Session revocation denial audit unavailable.")
                return private_response(
                    {"detail": "Security auditing unavailable."},
                    503,
                )

            return private_response(
                {"detail": "Session revocation could not be authorized."},
                status_code,
            )

        try:
            wait = consume(
                [
                    Budget("mfa_account", str(request.user.pk)),
                    Budget("mfa_ip", request.rate_limit_ip),
                ]
            )
        except LimiterUnavailable:
            response = rejection()
            response["Cache-Control"] = "private, no-store"
            return response

        if wait:
            response = rejection(wait)
            response["Cache-Control"] = "private, no-store"
            return response

        serializer = MFARecoveryRequestSerializer(data=request.data)

        if not serializer.is_valid():
            return denied(400, "invalid_request")

        try:
            account_id = self.target_id(pk)

            result = execute_service(
                request,
                execute_reviewed_revocation,
                request=request,
                account_id=account_id,
                **serializer.validated_data,
            )
        except MFARecoveryConflict:
            return denied(409, "state_conflict")
        except PermissionDenied:
            return denied(403, "authorization_rejected")
        except ValidationError:
            return denied(400, "invalid_request")
        except MFAUnavailable:
            return denied(503, "authenticator_unavailable")

        return private_response(result)

    @extend_schema(
        responses={
            200: SecurityEventPageSerializer,
            400: AdministrationErrorSerializer,
            401: AdministrationErrorSerializer,
            403: AdministrationErrorSerializer,
        },
    )
    @action(
        detail=False,
        methods=["get"],
        url_path="security-events",
    )
    def security_events(self, request):
        from .admin_event_queries import security_event_page

        require_capability(
            request,
            Capability.SECURITY_EVENTS_VIEW,
        )

        if not administrator_mfa_is_valid(request):
            return private_response(
                {"detail": "Verified administrator required."},
                403,
            )

        try:
            result = security_event_page(request.query_params)
        except ValidationError:
            return private_response(
                {"detail": "Invalid security event filters."},
                400,
            )

        return private_response(result)

    @extend_schema(
        responses={
            200: SecurityEventPageSerializer,
            400: AdministrationErrorSerializer,
            401: AdministrationErrorSerializer,
            403: AdministrationErrorSerializer,
        },
    )
    @action(
        detail=False,
        methods=["get"],
        url_path="administrative-audit",
    )
    def administrative_audit(self, request):
        from .admin_event_queries import administrative_audit_page

        require_capability(
            request,
            Capability.ADMINISTRATIVE_AUDIT_VIEW,
        )

        if not administrator_mfa_is_valid(request):
            return private_response(
                {"detail": "Verified administrator required."},
                403,
            )

        try:
            result = administrative_audit_page(request.query_params)
        except ValidationError:
            return private_response(
                {"detail": "Invalid administrative audit filters."},
                400,
            )

        return private_response(result)

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "private, no-store"
        return response
