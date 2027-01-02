from django.apps import AppConfig


class MigrationStagingConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "migration_staging"
