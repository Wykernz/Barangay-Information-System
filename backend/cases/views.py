from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response

from audit.services import record_event
from common.permissions import StrictModelPermissions

from .models import CaseActivity, CaseAttachment, CaseCategory, ComplaintCase
from .permissions import CaseAccessPermission
from .serializers import (
    CaseActivitySerializer,
    CaseAssignSerializer,
    CaseAttachmentSerializer,
    CaseAttachmentUploadSerializer,
    CaseCategorySerializer,
    CaseNoteSerializer,
    CaseTransitionSerializer,
    ComplaintCaseCreateSerializer,
    ComplaintCaseSerializer,
)
from .services import (
    CaseWorkflowError,
    add_case_activity,
    add_case_attachment,
    assign_case,
    register_case,
    transition_case,
)


def _require_case_perms(user, *permissions: str) -> None:
    if not user.has_perms(permissions):
        raise PermissionDenied("This case action is not permitted for this account.")


def _workflow_error(error: CaseWorkflowError) -> Response:
    return Response({"detail": str(error)}, status=status.HTTP_409_CONFLICT)


class CaseCategoryViewSet(viewsets.ModelViewSet):
    permission_classes = (CaseAccessPermission, StrictModelPermissions)
    http_method_names = ("get", "post", "patch", "head", "options")
    serializer_class = CaseCategorySerializer
    queryset = CaseCategory.objects.all()
    filterset_fields = ("is_active",)
    search_fields = ("name", "description")
    ordering = ("name",)

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)


class ComplaintCaseViewSet(viewsets.ModelViewSet):
    permission_classes = (CaseAccessPermission, StrictModelPermissions)
    http_method_names = ("get", "post", "patch", "head", "options")
    serializer_class = ComplaintCaseSerializer
    queryset = ComplaintCase.objects.select_related("category", "assigned_officer")
    filterset_fields = ("category", "status", "assigned_officer")
    search_fields = ("reference", "title", "complainant_name", "respondent_name")
    ordering_fields = ("created_at", "incident_date", "status")
    ordering = ("-created_at",)

    @extend_schema(
        request=ComplaintCaseCreateSerializer,
        responses={201: ComplaintCaseSerializer},
    )
    def create(self, request, *args, **kwargs):
        serializer = ComplaintCaseCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            case = register_case(actor=request.user, **serializer.validated_data)
        except CaseWorkflowError as error:
            return _workflow_error(error)
        return Response(ComplaintCaseSerializer(case).data, status=status.HTTP_201_CREATED)

    @extend_schema(request=CaseAssignSerializer, responses=ComplaintCaseSerializer)
    @action(
        detail=True,
        methods=("post",),
        url_path="assign",
        permission_classes=(CaseAccessPermission,),
    )
    def assign(self, request, pk=None):
        _require_case_perms(request.user, "cases.change_complaintcase")
        case = self.get_object()
        serializer = CaseAssignSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            updated = assign_case(actor=request.user, case=case, **serializer.validated_data)
        except CaseWorkflowError as error:
            return _workflow_error(error)
        return Response(ComplaintCaseSerializer(updated).data)

    @extend_schema(request=CaseNoteSerializer, responses={201: CaseActivitySerializer})
    @action(
        detail=True,
        methods=("get", "post"),
        url_path="activities",
        permission_classes=(CaseAccessPermission,),
    )
    def activities(self, request, pk=None):
        if request.method == "GET":
            _require_case_perms(request.user, "cases.view_complaintcase")
            case = self.get_object()
            entries = CaseActivity.objects.select_related("actor").filter(case=case)
            return Response(CaseActivitySerializer(entries, many=True).data)
        _require_case_perms(request.user, "cases.change_complaintcase")
        case = self.get_object()
        serializer = CaseNoteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            entry = add_case_activity(
                actor=request.user, case=case, note=serializer.validated_data["note"]
            )
        except CaseWorkflowError as error:
            return _workflow_error(error)
        return Response(CaseActivitySerializer(entry).data, status=status.HTTP_201_CREATED)

    def _run_transition(self, request, target_status: str) -> Response:
        _require_case_perms(request.user, "cases.change_complaintcase")
        case = self.get_object()
        serializer = CaseTransitionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            updated = transition_case(
                actor=request.user,
                case=case,
                new_status=target_status,
                note=serializer.validated_data.get("note", ""),
            )
        except CaseWorkflowError as error:
            return _workflow_error(error)
        return Response(ComplaintCaseSerializer(updated).data)

    @extend_schema(request=CaseTransitionSerializer, responses=ComplaintCaseSerializer)
    @action(
        detail=True,
        methods=("post",),
        url_path="review",
        permission_classes=(CaseAccessPermission,),
    )
    def mark_in_review(self, request, pk=None):
        return self._run_transition(request, "IN_REVIEW")

    @extend_schema(request=CaseTransitionSerializer, responses=ComplaintCaseSerializer)
    @action(
        detail=True,
        methods=("post",),
        url_path="resolve",
        permission_classes=(CaseAccessPermission,),
    )
    def resolve(self, request, pk=None):
        return self._run_transition(request, "RESOLVED")

    @extend_schema(request=CaseTransitionSerializer, responses=ComplaintCaseSerializer)
    @action(
        detail=True,
        methods=("post",),
        url_path="withdraw",
        permission_classes=(CaseAccessPermission,),
    )
    def withdraw(self, request, pk=None):
        return self._run_transition(request, "WITHDRAWN")

    @extend_schema(request=CaseTransitionSerializer, responses=ComplaintCaseSerializer)
    @action(
        detail=True,
        methods=("post",),
        url_path="refer",
        permission_classes=(CaseAccessPermission,),
    )
    def refer(self, request, pk=None):
        return self._run_transition(request, "REFERRED")

    @extend_schema(request=CaseTransitionSerializer, responses=ComplaintCaseSerializer)
    @action(
        detail=True,
        methods=("post",),
        url_path="close",
        permission_classes=(CaseAccessPermission,),
    )
    def close(self, request, pk=None):
        return self._run_transition(request, "CLOSED")

    @extend_schema(
        request=CaseAttachmentUploadSerializer,
        responses={200: CaseAttachmentSerializer(many=True), 201: CaseAttachmentSerializer},
    )
    @action(
        detail=True,
        methods=("get", "post"),
        url_path="attachments",
        permission_classes=(CaseAccessPermission,),
        parser_classes=(MultiPartParser,),
    )
    def attachments(self, request, pk=None):
        if request.method == "GET":
            _require_case_perms(request.user, "cases.view_complaintcase")
            case = self.get_object()
            rows = CaseAttachment.objects.filter(case=case)
            return Response(CaseAttachmentSerializer(rows, many=True).data)
        _require_case_perms(request.user, "cases.change_complaintcase")
        case = self.get_object()
        serializer = CaseAttachmentUploadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            attachment = add_case_attachment(
                actor=request.user,
                case=case,
                uploaded_file=serializer.validated_data["file"],
                description=serializer.validated_data.get("description", ""),
            )
        except CaseWorkflowError as error:
            return _workflow_error(error)
        return Response(CaseAttachmentSerializer(attachment).data, status=status.HTTP_201_CREATED)

    @extend_schema(
        parameters=[OpenApiParameter("attachment_id", str, OpenApiParameter.PATH)],
        responses={(200, "application/octet-stream"): bytes},
    )
    @action(
        detail=True,
        methods=("get",),
        url_path=r"attachments/(?P<attachment_id>[^/.]+)/download",
        permission_classes=(CaseAccessPermission,),
    )
    def download_attachment(self, request, pk=None, attachment_id=None):
        _require_case_perms(request.user, "cases.view_complaintcase")
        case = self.get_object()
        attachment = get_object_or_404(CaseAttachment, pk=attachment_id, case=case)
        if not attachment.file:
            raise Http404
        try:
            handle = attachment.file.open("rb")
        except FileNotFoundError:
            raise Http404 from None
        record_event(
            action="cases.attachment.downloaded",
            target=case,
            actor=request.user,
            metadata={"attachment_id": str(attachment.pk)},
        )
        response = FileResponse(
            handle,
            as_attachment=True,
            filename=attachment.original_filename,
            content_type=attachment.content_type or "application/octet-stream",
        )
        response["Cache-Control"] = "private, no-store"
        return response
