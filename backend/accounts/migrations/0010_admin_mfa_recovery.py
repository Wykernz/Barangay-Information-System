"""Add explicit administrator authenticator recovery state."""

from django.db import migrations, models


def guard_reverse(apps, schema_editor):
    credential = apps.get_model("accounts", "AdministratorMFA")

    if (
        credential.objects.using(schema_editor.connection.alias)
        .filter(
            recovery_requested_at__isnull=False,
        )
        .exists()
    ):
        raise RuntimeError("Pending authenticator recovery prevents reversal.")


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0009_administrator_identity_onboarding"),
    ]

    operations = [
        migrations.AddField(
            model_name="administratormfa",
            name="recovery_requested_at",
            field=models.DateTimeField(
                null=True,
                blank=True,
                editable=False,
            ),
        ),
        migrations.AddConstraint(
            model_name="administratormfa",
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(recovery_requested_at__isnull=True)
                    | models.Q(
                        confirmed_at__isnull=True,
                        last_accepted_step__isnull=True,
                    )
                ),
                name="admin_mfa_recovery_consistent",
            ),
        ),
        migrations.RunPython(
            migrations.RunPython.noop,
            guard_reverse,
        ),
    ]
