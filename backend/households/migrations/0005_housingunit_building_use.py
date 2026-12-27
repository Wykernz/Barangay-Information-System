from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("households", "0004_housingunit_purok_sitio"),
    ]

    operations = [
        migrations.AddField(
            model_name="housingunit",
            name="building_use",
            field=models.CharField(
                choices=[
                    ("Not recorded", "Not recorded"),
                    ("Residential", "Residential"),
                    ("Commercial", "Commercial"),
                    ("Mixed-Use", "Mixed-Use"),
                    ("Institutional", "Institutional"),
                    ("Other", "Other"),
                ],
                default="Not recorded",
                max_length=20,
            ),
        ),
        migrations.AddConstraint(
            model_name="housingunit",
            constraint=models.CheckConstraint(
                condition=models.Q(
                    building_use__in=(
                        "Not recorded",
                        "Residential",
                        "Commercial",
                        "Mixed-Use",
                        "Institutional",
                        "Other",
                    )
                ),
                name="housing_building_use_valid",
            ),
        ),
    ]
