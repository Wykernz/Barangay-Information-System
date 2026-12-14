"""Offline deployment configuration checks; never contact infrastructure."""

from importlib.util import find_spec

from django.conf import settings
from django.core.checks import Error, Tags, register


@register(Tags.security, deploy=True)
def rate_limit_deployment_checks(app_configs, **kwargs):
    config = settings.RATE_LIMITS
    if config["BACKEND"] != "redis":
        return [
            Error(
                "SEC-01 local counters are development-only; configure a shared Redis primary.",
                id="security.E901",
            )
        ]
    errors = []
    if not config["REDIS_URL"]:
        errors.append(Error("SEC-01 requires BIMS_RATE_LIMIT_REDIS_URL.", id="security.E902"))
    if find_spec("redis") is None:
        errors.append(
            Error(
                "Install backend/requirements-security.txt in the application virtualenv.",
                id="security.E903",
            )
        )
    return errors
