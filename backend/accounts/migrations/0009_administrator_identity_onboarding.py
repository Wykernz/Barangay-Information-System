"""Add dedicated administrator identity provenance."""

from django.db import migrations, models


def guard_reverse(apps, schema_editor):
    state = apps.get_model("accounts", "AccountAuthorization")
    if (
        state.objects.using(schema_editor.connection.alias)
        .filter(provisioning_origin="administrator_identity")
        .exists()
    ):
        raise RuntimeError(
            "Administrator identities prevent reversal; reviewed roll-forward required."
        )


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0008_staff_identity_onboarding"),
    ]

    operations = [
        migrations.AlterField(
            model_name="accountauthorization",
            name="provisioning_origin",
            field=models.CharField(
                max_length=32,
                choices=[
                    ("existing", "existing"),
                    ("staff_identity", "staff_identity"),
                    ("administrator_identity", "administrator_identity"),
                ],
                default="existing",
                editable=False,
            ),
        ),
        migrations.RemoveConstraint(
            model_name="accountauthorization",
            name="account_auth_origin_role",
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
                                role__in=[
                                    "barangay_admin",
                                    "barangay_staff",
                                    "health_worker",
                                ],
                            )
                        )
                    )
                    | models.Q(
                        provisioning_origin="administrator_identity",
                        role__isnull=False,
                        role="system_admin",
                    )
                ),
                name="account_auth_origin_role",
            ),
        ),
        migrations.RunPython(
            migrations.RunPython.noop,
            guard_reverse,
        ),
    ]
