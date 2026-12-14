"""Validate GeoJSON and explicitly register a draft boundary."""

import json
from argparse import ArgumentTypeError
from decimal import Decimal, InvalidOperation
from pathlib import Path

from django.conf import settings
from django.contrib.gis.geos import GEOSGeometry
from django.contrib.gis.geos.error import GEOSException
from django.core.management.base import BaseCommand, CommandError
from rest_framework.exceptions import APIException

from accounts.models import User
from gis.boundary_services import register_boundary, storage_metric
from gis.measurements import MEASUREMENT_METHOD, validate_boundary

MAX_FILE_BYTES = 10 * 1024 * 1024


def load_boundary(path):
    """Read one bounded GeoJSON feature without modifying its geometry."""

    try:
        with Path(path).open("rb") as source:
            raw = source.read(MAX_FILE_BYTES + 1)

        if len(raw) > MAX_FILE_BYTES:
            raise CommandError("Boundary file exceeds 10 MiB.")

        document = json.loads(raw.decode("utf-8-sig"))

    except (OSError, UnicodeError, ValueError) as exc:
        raise CommandError("Unable to read boundary GeoJSON.") from exc

    if not isinstance(document, dict):
        raise CommandError("GeoJSON must contain an object.")

    if document.get("type") != "FeatureCollection":
        raise CommandError("A GeoJSON FeatureCollection is required.")

    if "crs" in document:
        raise CommandError("Legacy GeoJSON CRS declarations are unsupported.")

    metadata = document.get("metadata")

    if not isinstance(metadata, dict):
        raise CommandError("Boundary metadata is required.")

    if metadata.get("crs") != "EPSG:4326":
        raise CommandError("Boundary CRS must be EPSG:4326.")

    features = document.get("features")

    if not isinstance(features, list) or len(features) != 1:
        raise CommandError("Exactly one boundary feature is required.")

    feature = features[0]

    if not isinstance(feature, dict) or feature.get("type") != "Feature":
        raise CommandError("Invalid GeoJSON feature.")

    geometry_data = feature.get("geometry")

    if not isinstance(geometry_data, dict):
        raise CommandError("Boundary geometry is required.")

    if geometry_data.get("type") not in ("Polygon", "MultiPolygon"):
        raise CommandError("Only Polygon and MultiPolygon are supported.")

    if "crs" in feature or "crs" in geometry_data:
        raise CommandError("Nested CRS declarations are unsupported.")

    try:
        geometry = GEOSGeometry(
            json.dumps(geometry_data, allow_nan=False),
            srid=4326,
        )
        validate_boundary(geometry)

    except (GEOSException, ValueError, TypeError) as exc:
        raise CommandError("Invalid boundary geometry.") from exc

    return geometry, metadata


def parse_tolerance(value: str) -> Decimal:
    """Parse a finite, nonnegative decimal tolerance."""
    try:
        result = Decimal(value)
    except InvalidOperation as exc:
        raise ArgumentTypeError("Tolerance must be a valid decimal number.") from exc

    if not result.is_finite() or result < 0:
        raise ArgumentTypeError("Tolerance must be finite and nonnegative.")

    return result


class Command(BaseCommand):
    help = (
        "Validate a GeoJSON boundary or explicitly register "
        "an immutable draft. Never approves or activates it."
    )

    def add_arguments(self, parser):
        parser.add_argument("file")
        parser.add_argument("--apply", action="store_true")
        parser.add_argument("--actor")
        parser.add_argument("--scope")
        parser.add_argument("--boundary-version", dest="version")
        parser.add_argument("--source-version")
        parser.add_argument("--staging-review")
        parser.add_argument("--metric-policy-version")
        parser.add_argument("--metric-acceptance")
        parser.add_argument("--tolerance-policy-version")
        parser.add_argument("--tolerance-m", type=parse_tolerance)
        parser.add_argument("--confirm-database")

    def handle(self, *args, **options):
        if not settings.GIS_ENABLED:
            raise CommandError("Native GIS is disabled.")

        geometry, metadata = load_boundary(options["file"])

        self.stdout.write(self.style.SUCCESS("Boundary geometry validation passed."))

        self.stdout.write(f"Name: {metadata.get('name', 'Not supplied')}")
        self.stdout.write(f"Geometry: {geometry.geom_type}")
        self.stdout.write(f"SRID: {geometry.srid}")
        self.stdout.write(f"Source: {metadata.get('source_agency', 'Not supplied')}")
        self.stdout.write(f"Source status: {metadata.get('status', 'Unknown')}")
        self.stdout.write("Official verification is not established by this command.")

        if not options["apply"]:
            self.stdout.write(self.style.SUCCESS("Dry run complete. No boundary registered."))
            return

        required = (
            "actor",
            "scope",
            "version",
            "source_version",
            "staging_review",
            "metric_policy_version",
            "metric_acceptance",
            "tolerance_policy_version",
            "tolerance_m",
            "confirm_database",
        )

        missing = [
            name for name in required if options.get(name) is None or options.get(name) == ""
        ]

        if missing:
            raise CommandError("Missing required apply arguments: " + ", ".join(missing))

        from django.db import connection

        with connection.cursor() as cursor:
            cursor.execute("SELECT current_database()")
            database_name = cursor.fetchone()[0]

        if database_name != options["confirm_database"]:
            raise CommandError("Database confirmation does not match.")

        actor = User.objects.filter(
            username=options["actor"],
            is_active=True,
        ).first()

        if actor is None:
            raise CommandError("Active actor account was not found.")

        provenance = {
            "publisher": metadata.get("source_agency"),
            "source_version": options["source_version"],
            "source_date": metadata.get("source_date"),
            "license_reference": metadata.get("licence_url"),
            "staging_review_reference": options["staging_review"],
        }

        metric_policy = {
            "adapter": MEASUREMENT_METHOD,
            "crs": "EPSG:4326",
            "units": "metres",
            "complete_ring_semantics": ("All exterior and interior boundary rings."),
            "acceptance_reference": options["metric_acceptance"],
        }

        try:
            tolerance = storage_metric(
                options["tolerance_m"],
                field="tolerance_m",
            )

            boundary = register_boundary(
                actor=actor,
                scope_key=options["scope"],
                version=options["version"],
                geometry=geometry,
                source_reference=metadata.get("source_url"),
                provenance=provenance,
                metric_policy_version=options["metric_policy_version"],
                tolerance_policy_version=options["tolerance_policy_version"],
                metric_policy=metric_policy,
                tolerance_m=tolerance,
            )

        except APIException as exc:
            raise CommandError(str(exc.detail)) from exc

        self.stdout.write(self.style.SUCCESS("Draft boundary registered."))
        self.stdout.write(f"Boundary ID: {boundary.pk}")
        self.stdout.write(f"Digest: {boundary.geometry_digest}")
        self.stdout.write(f"Status: {boundary.approval_status}")
        self.stdout.write("No approval or activation performed.")
