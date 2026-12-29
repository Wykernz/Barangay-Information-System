from drf_spectacular.utils import extend_schema
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from common.permissions import StrictModelPermissions

from .models import (
    Appointment,
    AppointmentService,
    AppointmentStatusHistory,
    ServiceClosure,
    ServiceOperatingHour,
)
from .serializers import (
    AppointmentCreateSerializer,
    AppointmentRescheduleSerializer,
    AppointmentSerializer,
    AppointmentServiceSerializer,
    AppointmentStatusHistorySerializer,
    AppointmentTransitionSerializer,
    ServiceClosureSerializer,
    ServiceOperatingHourSerializer,
)
from .services import (
    AppointmentWorkflowError,
    reschedule_appointment,
    schedule_appointment,
    transition_appointment,
)


def _require_permissions(user, *permissions: str) -> None:
    if not user.has_perms(permissions):
        raise PermissionDenied("This appointment action is not permitted for this account.")


def _workflow_error(error: AppointmentWorkflowError) -> Response:
    return Response({"detail": str(error)}, status=status.HTTP_409_CONFLICT)


class AppointmentBaseViewSet(viewsets.ModelViewSet):
    permission_classes = (StrictModelPermissions,)
    http_method_names = ("get", "post", "patch", "head", "options")

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)


class AppointmentServiceViewSet(AppointmentBaseViewSet):
    serializer_class = AppointmentServiceSerializer
    queryset = AppointmentService.objects.all()
    filterset_fields = ("is_active",)
    search_fields = ("name", "description")
    ordering_fields = ("name", "created_at", "updated_at")
    ordering = ("name",)


class ServiceOperatingHourViewSet(AppointmentBaseViewSet):
    serializer_class = ServiceOperatingHourSerializer
    queryset = ServiceOperatingHour.objects.select_related("service")
    filterset_fields = ("service", "day_of_week", "is_active")
    ordering = ("service", "day_of_week", "opens_at")


class ServiceClosureViewSet(AppointmentBaseViewSet):
    serializer_class = ServiceClosureSerializer
    queryset = ServiceClosure.objects.select_related("service")
    filterset_fields = ("service", "closed_on", "is_active")
    search_fields = ("reason",)
    ordering = ("-closed_on",)


class AppointmentViewSet(AppointmentBaseViewSet):
    serializer_class = AppointmentSerializer
    queryset = Appointment.objects.select_related("service", "resident")
    filterset_fields = ("service", "status", "resident")
    search_fields = ("reference", "visitor_name", "purpose", "service__name")
    ordering_fields = ("scheduled_start", "created_at", "status")
    ordering = ("scheduled_start",)

    @extend_schema(
        request=AppointmentCreateSerializer,
        responses={201: AppointmentSerializer},
    )
    def create(self, request, *args, **kwargs):
        serializer = AppointmentCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            appointment = schedule_appointment(actor=request.user, **serializer.validated_data)
        except AppointmentWorkflowError as error:
            return _workflow_error(error)
        return Response(
            AppointmentSerializer(appointment).data,
            status=status.HTTP_201_CREATED,
        )

    def _run_transition(self, request, target_status: str) -> Response:
        _require_permissions(request.user, "appointments.change_appointment")
        appointment = self.get_object()
        serializer = AppointmentTransitionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            updated = transition_appointment(
                actor=request.user,
                appointment=appointment,
                new_status=target_status,
                reason=serializer.validated_data.get("reason", ""),
            )
        except AppointmentWorkflowError as error:
            return _workflow_error(error)
        return Response(AppointmentSerializer(updated).data)

    @extend_schema(request=AppointmentTransitionSerializer, responses=AppointmentSerializer)
    @action(
        detail=True, methods=("post",), url_path="approve", permission_classes=(IsAuthenticated,)
    )
    def approve(self, request, pk=None):
        return self._run_transition(request, "APPROVED")

    @extend_schema(request=AppointmentTransitionSerializer, responses=AppointmentSerializer)
    @action(
        detail=True, methods=("post",), url_path="reject", permission_classes=(IsAuthenticated,)
    )
    def reject(self, request, pk=None):
        return self._run_transition(request, "REJECTED")

    @extend_schema(request=AppointmentTransitionSerializer, responses=AppointmentSerializer)
    @action(
        detail=True, methods=("post",), url_path="cancel", permission_classes=(IsAuthenticated,)
    )
    def cancel(self, request, pk=None):
        return self._run_transition(request, "CANCELLED")

    @extend_schema(request=AppointmentTransitionSerializer, responses=AppointmentSerializer)
    @action(
        detail=True, methods=("post",), url_path="complete", permission_classes=(IsAuthenticated,)
    )
    def complete(self, request, pk=None):
        return self._run_transition(request, "COMPLETED")

    @extend_schema(request=AppointmentTransitionSerializer, responses=AppointmentSerializer)
    @action(
        detail=True, methods=("post",), url_path="no-show", permission_classes=(IsAuthenticated,)
    )
    def no_show(self, request, pk=None):
        return self._run_transition(request, "NO_SHOW")

    @extend_schema(request=AppointmentRescheduleSerializer, responses=AppointmentSerializer)
    @action(
        detail=True,
        methods=("post",),
        url_path="reschedule",
        permission_classes=(IsAuthenticated,),
    )
    def reschedule(self, request, pk=None):
        _require_permissions(request.user, "appointments.change_appointment")
        appointment = self.get_object()
        serializer = AppointmentRescheduleSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            updated = reschedule_appointment(
                actor=request.user,
                appointment=appointment,
                **serializer.validated_data,
            )
        except AppointmentWorkflowError as error:
            return _workflow_error(error)
        return Response(AppointmentSerializer(updated).data)

    @extend_schema(responses=AppointmentStatusHistorySerializer(many=True))
    @action(
        detail=True, methods=("get",), url_path="history", permission_classes=(IsAuthenticated,)
    )
    def history(self, request, pk=None):
        _require_permissions(request.user, "appointments.view_appointment")
        appointment = self.get_object()
        entries = AppointmentStatusHistory.objects.select_related("actor").filter(
            appointment=appointment
        )
        return Response(AppointmentStatusHistorySerializer(entries, many=True).data)
