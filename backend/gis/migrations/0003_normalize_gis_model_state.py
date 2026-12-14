"""Normalize GIS migration state without changing database objects."""

import uuid

from django.contrib.gis.db.backends.base.models import SpatialRefSysMixin
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("gis", "0002_boundary_validation_evidence"),
    ]

    operations = [
        migrations.SeparateDatabaseAndState(
            database_operations=[],
            state_operations=[
                migrations.CreateModel(
                    name="PostGISGeometryColumns",
                    fields=[
                        (
                            "f_table_catalog",
                            models.CharField(max_length=256),
                        ),
                        (
                            "f_table_schema",
                            models.CharField(max_length=256),
                        ),
                        (
                            "f_table_name",
                            models.CharField(max_length=256),
                        ),
                        (
                            "f_geometry_column",
                            models.CharField(max_length=256),
                        ),
                        (
                            "coord_dimension",
                            models.IntegerField(),
                        ),
                        (
                            "srid",
                            models.IntegerField(
                                primary_key=True,
                                serialize=False,
                            ),
                        ),
                        (
                            "type",
                            models.CharField(max_length=30),
                        ),
                    ],
                    options={
                        "db_table": "geometry_columns",
                        "managed": False,
                    },
                ),
                migrations.CreateModel(
                    name="PostGISSpatialRefSys",
                    fields=[
                        (
                            "srid",
                            models.IntegerField(
                                primary_key=True,
                                serialize=False,
                            ),
                        ),
                        (
                            "auth_name",
                            models.CharField(max_length=256),
                        ),
                        (
                            "auth_srid",
                            models.IntegerField(),
                        ),
                        (
                            "srtext",
                            models.CharField(max_length=2048),
                        ),
                        (
                            "proj4text",
                            models.CharField(max_length=2048),
                        ),
                    ],
                    options={
                        "db_table": "spatial_ref_sys",
                        "managed": False,
                    },
                    bases=(
                        models.Model,
                        SpatialRefSysMixin,
                    ),
                ),
                migrations.AlterField(
                    model_name="boundaryactivation",
                    name="id",
                    field=models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                migrations.AlterField(
                    model_name="boundaryselection",
                    name="id",
                    field=models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                migrations.AlterField(
                    model_name="boundaryversion",
                    name="id",
                    field=models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                migrations.AlterField(
                    model_name="locationgeographicvalidation",
                    name="id",
                    field=models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
            ],
        ),
    ]
