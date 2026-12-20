from django.db import migrations, models


def classify_existing_inactive_accounts(apps, schema_editor):
    authorization = apps.get_model("accounts", "AccountAuthorization")

    authorization.objects.using(
        schema_editor.connection.alias
    ).filter(
        account__is_active=False,
        initial_activation_pending=False,
    ).update(
        inactive_reason="review_required",
    )


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0006_initial_activation_pending"),
    ]

    operations = [
        migrations.AddField(
            model_name="accountauthorization",
            name="inactive_reason",
            field=models.CharField(
                max_length=32,
                choices=[
                    ("deactivated", "Deactivated"),
                    ("role_changed", "Role changed"),
                    ("review_required", "Review required"),
                ],
                null=True,
                blank=True,
                default=None,
            ),
        ),
        migrations.AddField(
            model_name="accountauthorization",
            name="inactive_since",
            field=models.DateTimeField(
                null=True,
                blank=True,
                default=None,
            ),
        ),
        migrations.RunPython(
            classify_existing_inactive_accounts,
            migrations.RunPython.noop,
        ),
        migrations.AddConstraint(
            model_name="accountauthorization",
            constraint=models.CheckConstraint(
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
        ),
        migrations.AddConstraint(
            model_name="accountauthorization",
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(inactive_reason__isnull=True)
                    & models.Q(inactive_since__isnull=True)
                    | models.Q(inactive_reason="review_required")
                    & models.Q(inactive_reason__isnull=False)
                    & models.Q(inactive_since__isnull=True)
                    | models.Q(
                        inactive_reason__in=["deactivated", "role_changed"]
                    )
                    & models.Q(inactive_reason__isnull=False)
                    & models.Q(inactive_since__isnull=False)
                ),
                name="account_auth_inactive_timestamp",
            ),
        ),
        migrations.AddConstraint(
            model_name="accountauthorization",
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(initial_activation_pending=False)
                    | models.Q(inactive_reason__isnull=True)
                ),
                name="account_auth_pending_not_suspended",
            ),
        ),
    ]
