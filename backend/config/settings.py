"""Environment-configured foundation. PostgreSQL is always authoritative."""

import os
from pathlib import Path

from common.rate_limit_settings import load_rate_limits

BASE_DIR = Path(__file__).resolve().parent.parent
SECRET_KEY = os.environ["DJANGO_SECRET_KEY"]
DEBUG = os.environ.get("DJANGO_DEBUG", "false").lower() == "true"
RATE_LIMITS = load_rate_limits(os.environ, debug=DEBUG)
GIS_ENABLED = os.environ.get("DJANGO_ENABLE_GIS", "false").lower() == "true"
TRUST_PROXY_SSL_HEADER = os.environ.get("DJANGO_TRUST_PROXY_SSL_HEADER", "false").lower()
if TRUST_PROXY_SSL_HEADER not in {"true", "false"}:
    raise ValueError("DJANGO_TRUST_PROXY_SSL_HEADER must be true or false")
if TRUST_PROXY_SSL_HEADER == "true":
    # Only enable when the private ingress strips client-supplied forwarded headers.
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
ALLOWED_HOSTS = [
    host.strip()
    for host in os.environ.get("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")
    if host.strip()
]
INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.staticfiles",
    "rest_framework",
    "django_filters",
    "drf_spectacular",
    "accounts",
    "audit",
    "profiling",
    "households",
    "appointments",
    "cases",
    "migration_staging",
    "surveys",
    "assistance",
]
if GIS_ENABLED:
    # Preserve the local GIS label used by migrations and permissions.
    # GeoDjango spatial libraries do not require separate app registration.
    INSTALLED_APPS.append("gis")

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "common.middleware.PrivateApiCacheMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "accounts.session_security.AuthorizationSessionMiddleware",
    "accounts.credentials.CredentialRestrictionMiddleware",
    "accounts.admin_isolation.ManagedAccountIsolationMiddleware",
    "common.rate_limit_middleware.ApiRateLimitMiddleware",
    "accounts.access.HealthWorkerIsolationMiddleware",
    "audit.middleware.AuditContextMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
DATABASES = {
    "default": {
        "ENGINE": (
            "django.contrib.gis.db.backends.postgis"
            if GIS_ENABLED
            else "django.db.backends.postgresql"
        ),
        "NAME": os.environ["POSTGRES_DB"],
        "USER": os.environ["POSTGRES_USER"],
        "PASSWORD": os.environ["POSTGRES_PASSWORD"],
        "HOST": os.environ.get("POSTGRES_HOST", "127.0.0.1"),
        "PORT": os.environ.get("POSTGRES_PORT", "5432"),
        "OPTIONS": {"connect_timeout": 5},
    }
}
AUTH_USER_MODEL = "accounts.User"
DEFAULT_EXCEPTION_REPORTER_FILTER = "accounts.exception_filter.CredentialExceptionReporterFilter"
_temporary_lifetime = os.environ.get("BIMS_TEMPORARY_PASSWORD_SECONDS", "86400")
if (
    not _temporary_lifetime.isascii()
    or not _temporary_lifetime.isdecimal()
    or not 60 <= int(_temporary_lifetime) <= 604800
):
    raise ValueError("BIMS_TEMPORARY_PASSWORD_SECONDS must be from 60 to 604800")
TEMPORARY_PASSWORD_SECONDS = int(_temporary_lifetime)
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 12},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]
REST_FRAMEWORK = {
    "DEFAULT_THROTTLE_CLASSES": ["common.rate_limit_throttles.PhotographThrottle"],
    "DEFAULT_AUTHENTICATION_CLASSES": ["rest_framework.authentication.SessionAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_FILTER_BACKENDS": [
        "django_filters.rest_framework.DjangoFilterBackend",
        "rest_framework.filters.SearchFilter",
        "rest_framework.filters.OrderingFilter",
    ],
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 50,
}
SPECTACULAR_SETTINGS = {
    "TITLE": "BIMS staff API",
    "VERSION": "1.0.0",
    "POSTPROCESSING_HOOKS": [
        "drf_spectacular.hooks.postprocess_schema_enums",
        "common.rate_limit_schema.add_rate_limit_responses",
    ],
    "ENUM_NAME_OVERRIDES": {
        "AppointmentStatusEnum": "appointments.models.STATUS_CHOICES",
        "CaseStatusEnum": "cases.models.CASE_STATUS_CHOICES",
        "CaseActivityTypeEnum": "cases.models.ACTIVITY_TYPE_CHOICES",
        "ImportBatchStatusEnum": "migration_staging.models.BATCH_STATUS_CHOICES",
        "DataQualityIssueStatusEnum": "migration_staging.models.ISSUE_STATUS_CHOICES",
        "SurveyVerificationStatusEnum": "surveys.models.SURVEY_VERIFICATION_CHOICES",
        "SurveySourceMethodEnum": "surveys.models.SURVEY_SOURCE_METHOD_CHOICES",
        "AssistanceEnrollmentStatusEnum": "assistance.models.ENROLLMENT_STATUS_CHOICES",
    },
}
TIME_ZONE = "Asia/Manila"
USE_TZ = True
STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
PRIVATE_MEDIA_ROOT = Path(
    os.environ.get("PRIVATE_MEDIA_ROOT", BASE_DIR.parent / ".local/private-media")
).resolve()
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SECURE = not DEBUG
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_AGE = 1800
SESSION_EXPIRE_AT_BROWSER_CLOSE = True
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"

# Disabled until administrator authentication and acceptance are complete.
ADMINISTRATION_ENABLED = os.environ.get("BIMS_ADMINISTRATION_ENABLED", "false").lower() == "true"
