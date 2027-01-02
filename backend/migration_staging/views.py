from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from common.permissions import StrictModelPermissions

from .models import ImportBatch, StagingRecord
from .serializers import (
    ImportBatchDetailSerializer,
    ImportBatchListSerializer,
    PromoteBatchResponseSerializer,
    ReviewRecordInputSerializer,
    StageBatchInputSerializer,
    StagingRecordSerializer,
)
from .services import (
    MigrationConflictError,
    promote_import_batch,
    review_staging_record,
    stage_resident_batch,
)


class ImportBatchViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = (StrictModelPermissions,)
    queryset = ImportBatch.objects.select_related("created_by", "promoted_by").prefetch_related(
        "records__issues",
        "records__reviewer",
        "records__promoted_resident",
    )
    http_method_names = ("get", "post", "head", "options")

    def get_serializer_class(self):
        if self.action == "create":
            return StageBatchInputSerializer
        if self.action == "list":
            return ImportBatchListSerializer
        return ImportBatchDetailSerializer

    @extend_schema(request=StageBatchInputSerializer, responses={201: ImportBatchDetailSerializer})
    def create(self, request, *args, **kwargs):
        serializer = StageBatchInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        batch = stage_resident_batch(
            actor=request.user,
            source_label=serializer.validated_data["source_label"],
            rows=serializer.validated_data["rows"],
            schema_version=serializer.validated_data["schema_version"],
        )
        return Response(
            ImportBatchDetailSerializer(self.get_queryset().get(pk=batch.pk)).data,
            status=status.HTTP_201_CREATED,
        )

    @extend_schema(
        parameters=[
            OpenApiParameter(
                "record_id",
                OpenApiTypes.UUID,
                OpenApiParameter.PATH,
                description="Staging record UUID.",
            )
        ],
        request=ReviewRecordInputSerializer,
        responses={200: StagingRecordSerializer},
    )
    @action(
        detail=True,
        methods=("post",),
        url_path=r"records/(?P<record_id>[^/.]+)/review",
    )
    def review_record(self, request, pk=None, record_id=None):
        if not request.user.has_perm("migration_staging.change_importbatch"):
            raise PermissionDenied("Reviewing staged records requires batch change permission.")
        get_object_or_404(ImportBatch, pk=pk)
        get_object_or_404(StagingRecord, pk=record_id, batch_id=pk)
        serializer = ReviewRecordInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            record = review_staging_record(
                batch_id=pk,
                record_id=record_id,
                decision=serializer.validated_data["decision"],
                actor=request.user,
                note=serializer.validated_data["note"],
            )
        except MigrationConflictError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
        return Response(StagingRecordSerializer(record).data)

    @extend_schema(request=None, responses={200: PromoteBatchResponseSerializer})
    @action(detail=True, methods=("post",), url_path="promote")
    def promote(self, request, pk=None):
        if not request.user.has_perms(
            ("migration_staging.change_importbatch", "profiling.add_resident")
        ):
            raise PermissionDenied(
                "Promoting a batch requires batch change and resident add permissions."
            )
        get_object_or_404(ImportBatch, pk=pk)
        try:
            batch, promoted_rows, already_promoted = promote_import_batch(
                batch_id=pk,
                actor=request.user,
            )
        except MigrationConflictError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
        return Response(
            {
                "batch": ImportBatchDetailSerializer(self.get_queryset().get(pk=batch.pk)).data,
                "promoted_rows": promoted_rows,
                "already_promoted": already_promoted,
            }
        )
