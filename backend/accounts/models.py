from django.conf import settings
from django.contrib.auth.models import AbstractUser
from django.db import models

from common.models import RecordedByModel

from .capabilities import GRANT_STORAGE_CAPABILITIES, Role


class User(AbstractUser):
    """Named staff accounts; domain permissions are introduced per vertical slice."""

    password_change_required = models.BooleanField(default=False)
    temporary_password_issued_at = models.DateTimeField(null=True, blank=True)
    temporary_password_expires_at = models.DateTimeField(null=True, blank=True)
    password_changed_at = models.DateTimeField(null=True, blank=True)

    class Meta(AbstractUser.Meta):
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(
                        temporary_password_issued_at__isnull=True,
                        temporary_password_expires_at__isnull=True,
                    )
                    | models.Q(
                        password_change_required=True,
                        temporary_password_issued_at__isnull=False,
                        temporary_password_expires_at__isnull=False,
                        temporary_password_expires_at__gt=models.F("temporary_password_issued_at"),
                    )
                ),
                name="account_temporary_password_consistent",
            ),
        ]


class HealthAssessment(RecordedByModel):
    person = models.ForeignKey(
        "profiling.Resident", on_delete=models.PROTECT, related_name="health_assessments"
    )
    assessment_date = models.DateField()
    pregnancy_notes = models.TextField(blank=True, max_length=2000)
    family_planning_notes = models.TextField(blank=True, max_length=2000)
    tb_screening_notes = models.TextField(blank=True, max_length=2000)
    other_health_notes = models.TextField(blank=True, max_length=2000)

    class Meta:
        ordering = ("-assessment_date", "-created_at", "-id")


class AccountAuthorization(models.Model):
    """Explicit authorization state, independent of legacy Django groups."""

    account = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="authorization_state",
    )
    role = models.CharField(
        max_length=32,
        choices=[(role.value, role.value) for role in Role],
        null=True,
        blank=True,
        default=None,
    )
    provisioning_origin = models.CharField(
        max_length=32,
        choices=[
            ("existing", "existing"),
            ("staff_identity", "staff_identity"),
            ("administrator_identity", "administrator_identity"),
        ],
        default="existing",
        editable=False,
    )
    revision = models.PositiveBigIntegerField(default=1)
    initial_activation_pending = models.BooleanField(default=False)

    inactive_reason = models.CharField(
        max_length=32,
        choices=[
            ("deactivated", "Deactivated"),
            ("role_changed", "Role changed"),
            ("review_required", "Review required"),
        ],
        null=True,
        blank=True,
        default=None,
    )
    inactive_since = models.DateTimeField(
        null=True,
        blank=True,
        default=None,
    )

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(role__isnull=True)
                | models.Q(role__in=[role.value for role in Role]),
                name="account_auth_valid_role",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(
                        provisioning_origin="existing",
                        role__isnull=False,
                        role__in=[role.value for role in Role],
                    )
                    | (
                        models.Q(provisioning_origin="staff_identity")
                        & (
                            models.Q(role__isnull=True)
                            | models.Q(
                                role__isnull=False,
                                role__in=[
                                    Role.BARANGAY_ADMIN,
                                    Role.BARANGAY_STAFF,
                                    Role.HEALTH_WORKER,
                                ],
                            )
                        )
                    )
                    | models.Q(
                        provisioning_origin="administrator_identity",
                        role__isnull=False,
                        role=Role.SYSTEM_ADMIN,
                    )
                ),
                name="account_auth_origin_role",
            ),
            models.CheckConstraint(
                condition=models.Q(role__isnull=False) | models.Q(initial_activation_pending=False),
                name="account_auth_unassigned_not_pending",
            ),
            models.CheckConstraint(
                condition=models.Q(revision__gte=1),
                name="account_auth_positive_revision",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(inactive_reason__isnull=True)
                    | models.Q(
                        inactive_reason__in=[
                            "deactivated",
                            "role_changed",
                            "review_required",
                        ]
                    )
                ),
                name="account_auth_valid_inactive_reason",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(inactive_reason__isnull=True) & models.Q(inactive_since__isnull=True)
                    | models.Q(inactive_reason="review_required")
                    & models.Q(inactive_reason__isnull=False)
                    & models.Q(inactive_since__isnull=True)
                    | models.Q(inactive_reason__in=["deactivated", "role_changed"])
                    & models.Q(inactive_reason__isnull=False)
                    & models.Q(inactive_since__isnull=False)
                ),
                name="account_auth_inactive_timestamp",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(initial_activation_pending=False)
                    | models.Q(inactive_reason__isnull=True)
                ),
                name="account_auth_pending_not_suspended",
            ),
        ]


class CapabilityGrant(models.Model):
    """An explicit capability grant, optionally limited to one record."""

    authorization = models.ForeignKey(
        AccountAuthorization,
        on_delete=models.CASCADE,
        related_name="capability_grants",
    )
    capability = models.CharField(
        max_length=64,
        choices=[(capability.value, capability.value) for capability in GRANT_STORAGE_CAPABILITIES],
    )
    resource = models.CharField(max_length=64, blank=True, default="")
    record_id = models.UUIDField(null=True, blank=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(
                    capability__in=[capability.value for capability in GRANT_STORAGE_CAPABILITIES]
                ),
                name="account_grant_valid_capability",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(resource="", record_id__isnull=True)
                    | (~models.Q(resource="") & models.Q(record_id__isnull=False))
                ),
                name="account_grant_complete_scope",
            ),
            models.UniqueConstraint(
                fields=["authorization", "capability"],
                condition=models.Q(record_id__isnull=True),
                name="account_grant_unique_global",
            ),
            models.UniqueConstraint(
                fields=[
                    "authorization",
                    "capability",
                    "resource",
                    "record_id",
                ],
                condition=models.Q(record_id__isnull=False),
                name="account_grant_unique_record",
            ),
        ]


class AdministratorMFA(models.Model):
    """Encrypted authenticator credential for a managed administrator."""

    authorization = models.OneToOneField(
        AccountAuthorization,
        on_delete=models.CASCADE,
        related_name="administrator_mfa",
    )
    encrypted_secret = models.BinaryField(editable=False)
    confirmed_at = models.DateTimeField(null=True, blank=True)

    recovery_requested_at = models.DateTimeField(
        null=True,
        blank=True,
        editable=False,
    )
    last_accepted_step = models.PositiveBigIntegerField(
        null=True,
        blank=True,
        editable=False,
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(
                        confirmed_at__isnull=True,
                        last_accepted_step__isnull=True,
                    )
                    | models.Q(
                        confirmed_at__isnull=False,
                        last_accepted_step__isnull=False,
                    )
                ),
                name="admin_mfa_confirmation_consistent",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(recovery_requested_at__isnull=True)
                    | models.Q(
                        confirmed_at__isnull=True,
                        last_accepted_step__isnull=True,
                    )
                ),
                name="admin_mfa_recovery_consistent",
            ),
        ]
