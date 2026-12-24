"""Add encrypted administrator authenticator credentials."""

import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0003_authorization"),
    ]

    operations = [
        migrations.CreateModel(
            name="AdministratorMFA",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True,
                        primary_key=True,
                        serialize=False,
                        verbose_name="ID",
                    ),
                ),
                ("encrypted_secret", models.BinaryField(editable=False)),
                (
                    "confirmed_at",
                    models.DateTimeField(blank=True, null=True),
                ),
                (
                    "last_accepted_step",
                    models.PositiveBigIntegerField(
                        blank=True,
                        editable=False,
                        null=True,
                    ),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "authorization",
                    models.OneToOneField(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="administrator_mfa",
                        to="accounts.accountauthorization",
                    ),
                ),
            ],
            options={
                "constraints": [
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
                ],
            },
        ),
    ]
