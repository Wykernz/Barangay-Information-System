"""Explicit confidential case access; never implied by generic admin or superuser."""

from rest_framework.permissions import BasePermission

CASE_ACCESS_GROUPS = (
    "Case Officers",
    "Case Administrators",
)


class CaseAccessPermission(BasePermission):
    """Require an active account with explicit case-group membership."""

    message = "Explicit complaint/case access is required for this resource."

    def has_permission(self, request, view):
        user = request.user
        return bool(
            user.is_authenticated
            and user.is_active
            and user.groups.filter(name__in=CASE_ACCESS_GROUPS).exists()
        )
