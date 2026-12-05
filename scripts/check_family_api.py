"""Validate family persistence and authorization using synthetic writes, all rolled back."""
import os
import sys
from pathlib import Path

from dev import load_environment

root = Path(__file__).resolve().parent.parent
load_environment(root / "backend" / ".env")
sys.path.insert(0, str(root / "backend"))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
import django

django.setup()
from django.conf import settings
from django.db import connection, transaction
from households.test_families import exercise_family_registry

if not settings.DEBUG or connection.vendor != "postgresql" or settings.DATABASES["default"]["HOST"] not in ("localhost", "127.0.0.1"):
    raise SystemExit("Requires local PostgreSQL development configuration.")
with transaction.atomic():
    exercise_family_registry()
    transaction.set_rollback(True)
print("PASS: family persistence, history, validation and permissions; synthetic writes rolled back.")
