from django.shortcuts import get_object_or_404
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from common.permissions import StrictModelPermissions

from .models import HouseholdSurveyObservation
from .serializers import (
    HouseholdSurveyObservationSerializer,
    VerifySurveyObservationInputSerializer,
)
from .services import record_survey_observation, verify_survey_observation


class HouseholdSurveyObservationViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = (StrictModelPermissions,)
    serializer_class = HouseholdSurveyObservationSerializer
    queryset = HouseholdSurveyObservation.objects.select_related(
        "household", "housing_unit", "form_definition", "created_by", "verified_by"
    ).all()
    filter_backends = (DjangoFilterBackend,)
    filterset_fields = ("household", "verification_status", "observed_on")
    http_method_names = ("get", "post", "head", "options")

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        observation = record_survey_observation(
            actor=request.user,
            validated_data=serializer.validated_data,
        )
        return Response(
            self.get_serializer(self.get_queryset().get(pk=observation.pk)).data,
            status=status.HTTP_201_CREATED,
        )

    @extend_schema(
        request=VerifySurveyObservationInputSerializer,
        responses={200: HouseholdSurveyObservationSerializer},
    )
    @action(detail=True, methods=("post",), url_path="verify")
    def verify(self, request, pk=None):
        if not request.user.has_perm("surveys.change_householdsurveyobservation"):
            raise PermissionDenied(
                "Verifying survey observations requires observation change permission."
            )
        get_object_or_404(HouseholdSurveyObservation, pk=pk)
        serializer = VerifySurveyObservationInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        observation = verify_survey_observation(
            observation_id=pk,
            verification_status=serializer.validated_data["verification_status"],
            note=serializer.validated_data["note"],
            actor=request.user,
        )
        return Response(self.get_serializer(self.get_queryset().get(pk=observation.pk)).data)
