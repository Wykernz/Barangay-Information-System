"""Expand managed identities; reverse guard runs before any reverse schema change."""

from django.db import migrations, models


def guard_reverse(apps, schema_editor):
    state = apps.get_model("accounts", "AccountAuthorization")
    if (
        state.objects.using(schema_editor.connection.alias)
        .filter(models.Q(provisioning_origin="staff_identity") | models.Q(role__isnull=True))
        .exists()
    ):
        raise RuntimeError("Staff identities prevent reversal; reviewed roll-forward required.")


class Migration(migrations.Migration):
    dependencies = [("accounts", "0007_account_lifecycle_state")]
    operations = [
        migrations.AddField(
            model_name="accountauthorization",
            name="provisioning_origin",
            field=models.CharField(
                max_length=32,
                choices=[("existing", "existing"), ("staff_identity", "staff_identity")],
                default="existing",
                editable=False,
            ),
        ),
        migrations.RemoveConstraint(
            model_name="accountauthorization", name="account_auth_valid_role"
        ),
        migrations.AlterField(
            model_name="accountauthorization",
            name="role",
            field=models.CharField(
                max_length=32,
                null=True,
                blank=True,
                default=None,
                choices=[
                    ("system_admin", "system_admin"),
                    ("barangay_admin", "barangay_admin"),
                    ("barangay_staff", "barangay_staff"),
                    ("health_worker", "health_worker"),
                ],
            ),
        ),
        migrations.AddConstraint(
            model_name="accountauthorization",
            constraint=models.CheckConstraint(
                condition=models.Q(role__isnull=True)
                | models.Q(
                    role__in=["system_admin", "barangay_admin", "barangay_staff", "health_worker"]
                ),
                name="account_auth_valid_role",
            ),
        ),
        migrations.AddConstraint(
            model_name="accountauthorization",
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(
                        provisioning_origin="existing",
                        role__isnull=False,
                        role__in=[
                            "system_admin",
                            "barangay_admin",
                            "barangay_staff",
                            "health_worker",
                        ],
                    )
                    | (
                        models.Q(provisioning_origin="staff_identity")
                        & (
                            models.Q(role__isnull=True)
                            | models.Q(
                                role__isnull=False,
                                role__in=["barangay_admin", "barangay_staff", "health_worker"],
                            )
                        )
                    )
                ),
                name="account_auth_origin_role",
            ),
        ),
        migrations.AddConstraint(
            model_name="accountauthorization",
            constraint=models.CheckConstraint(
                condition=models.Q(role__isnull=False) | models.Q(initial_activation_pending=False),
                name="account_auth_unassigned_not_pending",
            ),
        ),
        # Reverse operations execute in reverse order: guard BEFORE dropping checks/fields.
        migrations.RunPython(migrations.RunPython.noop, guard_reverse),
    ]
