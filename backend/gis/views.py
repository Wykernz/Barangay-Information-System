from drf_spectacular.utils import extend_schema
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response

from common.permissions import (
    ChangeModelPermissions,
    StrictModelPermissions,
)

from .dashboard import (
    RegistryBreakdownSerializer,
    registry_breakdown,
)
from .models import HousingLocation
from .serializers import HousingLocationSerializer
from .services import verify_housing_location
from .summary import (
    PropertyLocationSummarySerializer,
    property_location_summary,
)
from .validation_api import (
    GeographicValidationPermission,
    GeographicValidationRequestSerializer,
    GeographicValidationResponseSerializer,
    geographic_validation_response,
)


class CurrentLocationPagination(PageNumberPagination):
    """Bound explicit page sizes without limiting total map coverage."""

    page_size_query_param = "page_size"
    max_page_size = 200


class HousingLocationViewSet(
    mixins.CreateModelMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """Create corrections as revisions; never patch point provenance in place."""

    serializer_class = HousingLocationSerializer
    permission_classes = (StrictModelPermissions,)

    queryset = HousingLocation.objects.select_related("housing_unit")

    filterset_fields = (
        "housing_unit",
        "verification_status",
        "source",
        "collection_method",
    )

    ordering_fields = (
        "created_at",
        "verification_status",
    )

    ordering = ("-created_at",)

    def check_permissions(self, request):
        super().check_permissions(request)

        if request.method in ("GET", "HEAD", "OPTIONS"):
            if not request.user.has_perms(
                (
                    "gis.view_housinglocation",
                    "households.view_housingunit",
                )
            ):
                raise PermissionDenied("Housing and location read permissions required.")

    def create(self, request, *args, **kwargs):
        if not request.user.has_perms(
            [
                "gis.change_housinglocation",
                "gis.view_housinglocation",
                "households.view_housingunit",
            ]
        ):
            raise PermissionDenied("Housing and location read/correction permissions required.")

        return super().create(
            request,
            *args,
            **kwargs,
        )

    @action(
        detail=False,
        methods=("get",),
        url_path="property-summary",
    )
    @extend_schema(responses=PropertyLocationSummarySerializer)
    def property_summary(self, request):
        if not request.user.has_perm("households.view_housingunit"):
            raise PermissionDenied("Housing-unit read permission required.")

        return Response(property_location_summary())

    @action(
        detail=False,
        methods=("get",),
        url_path="registry-breakdown",
    )
    @extend_schema(responses=RegistryBreakdownSerializer)
    def registry_breakdown(self, request):
        required = (
            "households.view_housingunit",
            "households.view_household",
            "households.view_family",
            "profiling.view_resident",
        )

        if not request.user.has_perms(required):
            raise PermissionDenied("All registry view permissions are required for this breakdown.")

        return Response(registry_breakdown())

    @action(
        detail=False,
        methods=("get",),
        url_path="current",
    )
    def current(self, request):
        """Paginate current revisions without the GeoJSON projection's feature cap."""

        queryset = self.filter_queryset(self.get_queryset()).filter(superseded_by__isnull=True)

        ordering = tuple(
            queryset.query.order_by or self.ordering
        )
        queryset = queryset.order_by(*ordering, "pk")

        paginator = CurrentLocationPagination()

        page = paginator.paginate_queryset(
            queryset,
            request,
            view=self,
        )

        return paginator.get_paginated_response(
            self.get_serializer(
                page,
                many=True,
            ).data
        )

    @extend_schema(
        request=None,
        responses=HousingLocationSerializer,
    )
    @action(
        detail=True,
        methods=("post",),
        permission_classes=(ChangeModelPermissions,),
    )
    def verify(self, request, pk=None):
        if not request.user.has_perms(
            [
                "gis.view_housinglocation",
                "households.view_housingunit",
            ]
        ):
            raise PermissionDenied("Housing and location read permissions required.")

        location = self.get_object()

        verified = verify_housing_location(
            location=location,
            actor=request.user,
        )

        return Response(self.get_serializer(verified).data)

    @extend_schema(
        methods=["GET"],
        request=None,
        responses={
            200: GeographicValidationResponseSerializer,
        },
        description=(
            "Retrieve geographic validation evidence "
            "and its freshness against the configured "
            "authoritative boundary."
        ),
    )
    @extend_schema(
        methods=["POST"],
        request=GeographicValidationRequestSerializer,
        responses={
            200: GeographicValidationResponseSerializer,
            503: GeographicValidationResponseSerializer,
        },
        description=(
            "Request authoritative geographic validation "
            "using the server-configured scope and "
            "approved boundary policy."
        ),
    )
    @action(
        detail=True,
        methods=("get", "post"),
        url_path="geographic-validation",
        url_name="geographic-validation",
        permission_classes=(GeographicValidationPermission,),
    )
    def geographic_validation(self, request, pk=None):
        """Read or create geographic validation evidence."""

        location = self.get_object()

        return geographic_validation_response(
            request=request,
            location=location,
        )

    @action(
        detail=False,
        methods=("get",),
    )
    def geojson(self, request):
        queryset = self.filter_queryset(self.get_queryset()).filter(superseded_by__isnull=True)

        total = queryset.count()

        features = [
            {
                "type": "Feature",
                "id": str(location.id),
                "geometry": {
                    "type": "Point",
                    "coordinates": [
                        location.point.x,
                        location.point.y,
                    ],
                },
                "properties": {
                    "housing_unit": str(location.housing_unit_id),
                    "housing_reference": (location.housing_unit.reference),
                    "verification_status": (location.verification_status),
                    "accuracy_m": (
                        str(location.accuracy_m) if location.accuracy_m is not None else None
                    ),
                    "recorded_at": (location.created_at.isoformat()),
                },
            }
            for location in queryset[:1000]
        ]

        return Response(
            {
                "type": "FeatureCollection",
                "features": features,
                "metadata": {
                    "returned": len(features),
                    "total": total,
                    "truncated": total > 1000,
                },
            }
        )
