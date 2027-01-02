from django.conf import settings
from django.urls import include, path
from drf_spectacular.utils import extend_schema
from drf_spectacular.views import SpectacularAPIView
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework.routers import DefaultRouter

from accounts.access import health_only
from accounts.credential_views import PasswordChangeView
from accounts.health_records import HealthAssessmentViewSet, health_subjects
from accounts.health_views import health_workspace
from accounts.models import AccountAuthorization
from accounts.serializers import StaffSessionSerializer
from accounts.views import csrf, sign_in, sign_out
from appointments.views import (
    AppointmentServiceViewSet,
    AppointmentViewSet,
    ServiceClosureViewSet,
    ServiceOperatingHourViewSet,
)
from assistance.views import AssistanceProgramViewSet, ProgramEnrollmentViewSet
from audit.views import AuditEventViewSet
from cases.views import CaseCategoryViewSet, ComplaintCaseViewSet
from common.overview import overview, summary_export
from common.readiness import readiness
from households import map_views
from households.views import (
    FamilyViewSet,
    HouseholdMembershipViewSet,
    HouseholdOccupancyViewSet,
    HouseholdViewSet,
    HousingUnitViewSet,
)
from migration_staging.views import ImportBatchViewSet
from profiling.views import FormDefinitionViewSet, ResidentViewSet
from surveys.views import HouseholdSurveyObservationViewSet


@extend_schema(responses=StaffSessionSerializer)
@api_view(["GET"])
def session(request):
    state = (
        AccountAuthorization.objects.filter(
            account_id=request.user.pk,
        )
        .values("role", "revision")
        .first()
    )

    return Response(
        {
            "username": request.user.username,
            "display_name": request.user.get_full_name().strip() or request.user.username,
            "health_only": health_only(request.user),
            "managed": state is not None,
            "role": state["role"] if state else None,
            "authorization_revision": (str(state["revision"]) if state else None),
            "password_change_required": request.user.password_change_required,
        }
    )


router = DefaultRouter()
router.register("audit/events", AuditEventViewSet, basename="audit-event")
router.register("health/assessments", HealthAssessmentViewSet, basename="health-assessment")
router.register("profile-forms", FormDefinitionViewSet, basename="profile-form")
router.register("residents", ResidentViewSet, basename="resident")
router.register("households", HouseholdViewSet, basename="household")
router.register("families", FamilyViewSet, basename="family")
router.register("housing-units", HousingUnitViewSet, basename="housing-unit")
router.register("household-memberships", HouseholdMembershipViewSet, basename="membership")
router.register("household-occupancies", HouseholdOccupancyViewSet, basename="occupancy")
router.register("appointment-services", AppointmentServiceViewSet, basename="appointment-service")
router.register("appointment-hours", ServiceOperatingHourViewSet, basename="appointment-hour")
router.register("appointment-closures", ServiceClosureViewSet, basename="appointment-closure")
router.register("appointments", AppointmentViewSet, basename="appointment")
router.register("case-categories", CaseCategoryViewSet, basename="case-category")
router.register("cases", ComplaintCaseViewSet, basename="case")
router.register("migration-batches", ImportBatchViewSet, basename="migration-batch")
router.register(
    "survey-observations",
    HouseholdSurveyObservationViewSet,
    basename="survey-observation",
)
router.register(
    "assistance-programs",
    AssistanceProgramViewSet,
    basename="assistance-program",
)
router.register(
    "assistance-enrollments",
    ProgramEnrollmentViewSet,
    basename="assistance-enrollment",
)
if settings.GIS_ENABLED:
    from gis.boundary_status import boundary_status
    from gis.views import HousingLocationViewSet

    router.register("housing-locations", HousingLocationViewSet, basename="housing-location")

urlpatterns = [
    path("api/v1/readiness/", readiness),
    path("api/v1/overview/", overview),
    path("api/v1/reports/summary-export/", summary_export),
    path("api/v1/gis/config/", map_views.configuration),
    *([path("api/v1/gis/boundary-status/", boundary_status)] if settings.GIS_ENABLED else []),
    path("api/v1/gis/tiles/<str:style>/<int:z>/<int:x>/<str:filename>", map_views.local_tile),
    path("api/v1/gis/households/", map_views.household_directory),
    path("api/v1/gis/households/<uuid:pk>/", map_views.household_detail),
    path("api/v1/gis/households/<uuid:pk>/location/", map_views.household_location),
    path("api/v1/health/workspace/", health_workspace),
    path("api/v1/health/subjects/", health_subjects),
    path("api/v1/auth/csrf/", csrf),
    path("api/v1/auth/login/", sign_in),
    path("api/v1/auth/logout/", sign_out),
    path("api/v1/auth/password-change/", PasswordChangeView.as_view()),
    path("api/v1/session/", session),
    path("api/v1/schema/", SpectacularAPIView.as_view()),
    *(
        [path("api/v1/administration/", include("accounts.admin_urls"))]
        if settings.ADMINISTRATION_ENABLED
        else []
    ),
    path("api/v1/", include(router.urls)),
]
