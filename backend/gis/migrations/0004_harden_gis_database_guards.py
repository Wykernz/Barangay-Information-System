"""Harden existing GIS database guards without rewriting historical migrations."""

from pathlib import Path

from django.db import migrations

SQL = Path(__file__).with_suffix(".sql").read_text(encoding="utf-8")


class Migration(migrations.Migration):
    atomic = True

    dependencies = [
        ("gis", "0003_normalize_gis_model_state"),
    ]

    operations = [
        migrations.RunSQL(
            sql=SQL,
            reverse_sql=None,
        ),
    ]
