"""Keep initial provisioning eligibility distinct from administrative deactivation."""

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("accounts", "0005_credential_state")]
    operations = [
        migrations.AddField(
            model_name="accountauthorization",
            name="initial_activation_pending",
            field=models.BooleanField(default=False),
        ),
    ]
