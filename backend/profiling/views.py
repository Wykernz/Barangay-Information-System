from django.db import transaction
from django.utils import timezone
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework.pagination import PageNumberPagination
from rest_framework import filters, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from audit.services import record_event
from common.permissions import ChangeModelPermissions, StrictModelPermissions

from .models import FormDefinition, Resident
from .registry_filters import filter_resident_category
from .resident_records import (
    resident_write_transaction,
    set_resident_archive_state,
)
from .serializers import (
    FormDefinitionSerializer,
    ResidentDuplicateCheckResponseSerializer,
    ResidentDuplicateCheckSerializer,
    ResidentSerializer,
)
from .services import find_resident_duplicate_candidates


class FormDefinitionViewSet(viewsets.ModelViewSet):
    serializer_class = FormDefinitionSerializer
    permission_classes = (StrictModelPermissions,)
    http_method_names = ("get", "post", "patch", "head", "options")
    queryset = FormDefinition.objects.prefetch_related("fields")
    filterset_fields = ("module", "status", "name")
    search_fields = ("name", "fields__label", "fields__key")
    ordering_fields = ("name", "version", "created_at", "updated_at")
    ordering = ("module", "name", "-version")

    def get_queryset(self):
        # Avoid duplicate rows when directory search matches several fields.
        return super().get_queryset().distinct()

    @extend_schema(request=None, responses=FormDefinitionSerializer)
    @transaction.atomic
    @action(
        detail=True,
        methods=("post",),
        permission_classes=(ChangeModelPermissions,),
    )
    def activate(self, request, pk=None):
        definition = self.get_object()
        if definition.status != FormDefinition.Status.DRAFT:
            return Response(
                {"detail": "Only a draft form can be activated."},
                status=status.HTTP_409_CONFLICT,
            )
        if not definition.fields.exists():
            return Response(
                {"detail": "Add at least one field before activation."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        definition.status = FormDefinition.Status.ACTIVE
        definition.save(update_fields=("status", "updated_at"))
        return Response(self.get_serializer(definition).data)

    @extend_schema(request=None, responses=FormDefinitionSerializer)
    @action(
        detail=True,
        methods=("post",),
        permission_classes=(ChangeModelPermissions,),
    )
    def archive(self, request, pk=None):
        definition = self.get_object()
        if definition.status != FormDefinition.Status.ACTIVE:
            return Response(
                {"detail": "Only an active form can be archived."},
                status=status.HTTP_409_CONFLICT,
            )
        definition.status = FormDefinition.Status.ARCHIVED
        definition.save(update_fields=("status", "updated_at"))
        return Response(self.get_serializer(definition).data)


class ResidentRegistryOrderingFilter(filters.OrderingFilter):
    """Use a unique tie-breaker for every directory ordering."""

    def get_ordering(self, request, queryset, view):
        ordering = super().get_ordering(request, queryset, view)

        if not ordering:
            return ("id",)

        if any(field.lstrip("-") == "id" for field in ordering):
            return ordering

        return (*ordering, "id")


class ResidentRegistryPagination(PageNumberPagination):
    """Bounded pagination for resident directory consumers."""

    page_size = 50
    page_size_query_param = "page_size"
    max_page_size = 100


class ResidentViewSet(viewsets.ModelViewSet):
    pagination_class = ResidentRegistryPagination
    filter_backends = tuple(
        ResidentRegistryOrderingFilter
        if backend is filters.OrderingFilter
        else backend
        for backend in viewsets.ModelViewSet.filter_backends
    )
    serializer_class = ResidentSerializer
    permission_classes = (StrictModelPermissions,)
    http_method_names = ("get", "post", "patch", "head", "options")

    queryset = Resident.objects.select_related("form_definition").prefetch_related(
        "form_definition__fields"
    )

    filterset_fields = (
        "verification_status",
        "form_definition",
        "record_status",
        "residency_classification",
        "is_archived",
        "purok",
    )
    search_fields = (
        "id",
        "reference",
        "given_name",
        "middle_name",
        "family_name",
        "suffix",
    )
    ordering_fields = (
        "family_name",
        "given_name",
        "created_at",
        "updated_at",
        "id",
    )
    ordering = ("family_name", "given_name", "id")

    def filter_queryset(self, queryset):
        queryset = super().filter_queryset(queryset)

        if self.action == "list":
            category = self.request.query_params.get("category", "")
            queryset = filter_resident_category(queryset, category)

        return queryset

    def get_queryset(self):
        queryset = super().get_queryset()

        if self.action in ("update", "partial_update", "verify"):
            # Lock only the resident, not the related form definition.
            # Validation must use the latest committed resident state.
            return queryset.select_for_update(of=("self",))

        return queryset

    @extend_schema(
        responses=inline_serializer(
            name="ResidentRegistryFilterOptions",
            fields={
                "puroks": serializers.ListField(
                    child=serializers.CharField()
                ),
                "record_statuses": serializers.ListField(
                    child=serializers.CharField()
                ),
            },
        ),
    )
    @action(
        detail=False,
        methods=("get",),
        url_path="filter-options",
    )
    def filter_options(self, request):
        """Return distinct registry filter values without resident profiles."""
        if not request.user.has_perm("profiling.view_resident"):
            raise PermissionDenied("Resident view permission is required.")

        queryset = self.get_queryset().order_by()

        puroks = list(
            queryset.exclude(purok__isnull=True)
            .exclude(purok="")
            .values_list("purok", flat=True)
            .order_by("purok")
            .distinct()
        )

        statuses = queryset.values_list(
            "record_status", flat=True
        ).order_by("record_status").distinct()

        record_statuses = sorted({
            value or "Not recorded" for value in statuses
        })

        response = Response({
            "puroks": puroks,
            "record_statuses": record_statuses,
        })
        response["Cache-Control"] = "private, no-store"
        return response

    def create(self, request, *args, **kwargs):
        with resident_write_transaction():
            return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        with resident_write_transaction():
            return super().update(request, *args, **kwargs)

    @extend_schema(
        request=None,
        responses=ResidentSerializer,
    )
    @action(
        detail=True,
        methods=("post",),
        permission_classes=(ChangeModelPermissions,),
    )
    def archive(self, request, pk=None):
        if not request.user.has_perm("profiling.view_resident"):
            raise PermissionDenied("Resident archival also requires resident view permission.")

        resident = set_resident_archive_state(
            actor=request.user,
            instance=self.get_object(),
            archived=True,
        )

        return Response(self.get_serializer(resident).data)

    @extend_schema(
        request=None,
        responses=ResidentSerializer,
    )
    @action(
        detail=True,
        methods=("post",),
        permission_classes=(ChangeModelPermissions,),
    )
    def restore(self, request, pk=None):
        if not request.user.has_perm("profiling.view_resident"):
            raise PermissionDenied("Resident restoration also requires resident view permission.")

        resident = set_resident_archive_state(
            actor=request.user,
            instance=self.get_object(),
            archived=False,
        )

        return Response(self.get_serializer(resident).data)

    @extend_schema(responses={(200, "image/jpeg"): bytes})
    @action(detail=True, methods=("get",))
    def photo(self, request, pk=None):
        from django.http import FileResponse, Http404

        resident = self.get_object()

        if not resident.photo:
            raise Http404

        try:
            response = FileResponse(
                resident.photo.open("rb"),
                content_type="image/jpeg",
            )
        except FileNotFoundError:
            raise Http404 from None

        response["Cache-Control"] = "private, no-store"

        return response

    @extend_schema(
        request=None,
        responses=ResidentSerializer,
    )
    @action(
        detail=True,
        methods=("post",),
        permission_classes=(ChangeModelPermissions,),
    )
    @transaction.atomic
    def verify(self, request, pk=None):
        resident = self.get_object()

        if resident.verification_status.upper() == Resident.VerificationStatus.VERIFIED:
            return Response(
                {"detail": "This resident is already verified."},
                status=status.HTTP_409_CONFLICT,
            )

        serializer = self.get_serializer(resident)

        updated = serializer.update(
            resident,
            {
                "verification_status": (Resident.VerificationStatus.VERIFIED),
                "verified_at": timezone.now(),
                "verified_by": request.user,
            },
        )

        return Response(self.get_serializer(updated).data)

    @extend_schema(
        request=ResidentDuplicateCheckSerializer,
        responses=ResidentDuplicateCheckResponseSerializer,
    )
    @action(
        detail=False,
        methods=("post",),
        url_path="duplicate-check",
    )
    def duplicate_check(self, request):
        if not request.user.has_perm("profiling.view_resident"):
            raise PermissionDenied("Duplicate review also requires resident view permission.")

        serializer = ResidentDuplicateCheckSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        data = serializer.validated_data
        candidates, truncated = find_resident_duplicate_candidates(**data)
        birth_date = data.get("birth_date")

        record_event(
            action="profiling.resident.duplicate_check",
            target=request.user,
            actor=request.user,
            metadata={
                "candidate_count": len(candidates),
                "truncated": truncated,
            },
        )

        return Response(
            {
                "candidates": [
                    {
                        "resident_id": candidate.pk,
                        "reference": candidate.reference,
                        "display_name": candidate.display_name,
                        "reasons": [
                            "Name and birthdate match."
                            if birth_date and candidate.birth_date == birth_date
                            else "Name matches; birthdate is not recorded for comparison."
                            if birth_date
                            else "Name matches; compare profile details manually."
                        ],
                    }
                    for candidate in candidates
                ],
                "truncated": truncated,
            }
        )
