from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("accounts", "0004_admin_mfa")]

    operations = [
        migrations.AddField(
            model_name="user",
            name="password_change_required",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="user",
            name="temporary_password_issued_at",
            field=models.DateTimeField(null=True, blank=True),
        ),
        migrations.AddField(
            model_name="user",
            name="temporary_password_expires_at",
            field=models.DateTimeField(null=True, blank=True),
        ),
        migrations.AddField(
            model_name="user",
            name="password_changed_at",
            field=models.DateTimeField(null=True, blank=True),
        ),
        migrations.AddConstraint(
            model_name="user",
            constraint=models.CheckConstraint(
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
        ),
    ]
