from django.shortcuts import get_object_or_404
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from common.permissions import StrictModelPermissions

from .models import AssistanceProgram, ProgramEnrollment
from .serializers import (
    AssistanceProgramSerializer,
    ProgramEnrollmentHistorySerializer,
    ProgramEnrollmentSerializer,
    TransitionEnrollmentInputSerializer,
)
from .services import AssistanceConflictError, enroll_household, transition_enrollment


class AssistanceProgramViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = (StrictModelPermissions,)
    serializer_class = AssistanceProgramSerializer
    queryset = AssistanceProgram.objects.all()
    http_method_names = ("get", "post", "patch", "head", "options")

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)


class ProgramEnrollmentViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = (StrictModelPermissions,)
    serializer_class = ProgramEnrollmentSerializer
    queryset = ProgramEnrollment.objects.select_related(
        "program", "household", "primary_resident", "created_by"
    ).all()
    filter_backends = (DjangoFilterBackend,)
    filterset_fields = ("program", "household", "status")
    http_method_names = ("get", "post", "head", "options")

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            enrollment = enroll_household(
                actor=request.user,
                validated_data=serializer.validated_data,
            )
        except AssistanceConflictError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
        return Response(
            self.get_serializer(self.get_queryset().get(pk=enrollment.pk)).data,
            status=status.HTTP_201_CREATED,
        )

    @extend_schema(
        request=TransitionEnrollmentInputSerializer,
        responses={200: ProgramEnrollmentSerializer},
    )
    @action(detail=True, methods=("post",), url_path="transition")
    def transition(self, request, pk=None):
        if not request.user.has_perm("assistance.change_programenrollment"):
            raise PermissionDenied(
                "Transitioning enrollments requires enrollment change permission."
            )
        get_object_or_404(ProgramEnrollment, pk=pk)
        serializer = TransitionEnrollmentInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            enrollment = transition_enrollment(
                enrollment_id=pk,
                new_status=serializer.validated_data["new_status"],
                reason=serializer.validated_data["reason"],
                effective_to=serializer.validated_data["effective_to"],
                actor=request.user,
            )
        except AssistanceConflictError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
        return Response(self.get_serializer(self.get_queryset().get(pk=enrollment.pk)).data)

    @extend_schema(responses={200: ProgramEnrollmentHistorySerializer(many=True)})
    @action(detail=True, methods=("get",), url_path="history")
    def history(self, request, pk=None):
        enrollment = get_object_or_404(ProgramEnrollment, pk=pk)
        rows = enrollment.history.select_related("created_by").all()
        return Response(ProgramEnrollmentHistorySerializer(rows, many=True).data)
