from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from audit.services import record_event
from profiling.models import Resident

from .access import HealthAccessPermission
from .models import HealthAssessment

MAX_SUBJECT_RESULTS = 15


class HealthSubjectSerializer(serializers.ModelSerializer):
    """Strictly minimized resident fields for explicit health subject selection."""

    class Meta:
        model = Resident
        fields = (
            "id",
            "reference",
            "given_name",
            "middle_name",
            "family_name",
            "suffix",
            "birth_date",
            "sex",
        )
        read_only_fields = fields


class HealthSubjectSearchResponseSerializer(serializers.Serializer):
    results = HealthSubjectSerializer(many=True, read_only=True)
    truncated = serializers.BooleanField(read_only=True)


@extend_schema(
    parameters=[
        OpenApiParameter(
            "q",
            OpenApiTypes.STR,
            required=True,
            description="Minimum 2-character search by resident reference or name.",
        )
    ],
    responses={200: HealthSubjectSearchResponseSerializer},
)
@api_view(["GET"])
@permission_classes([HealthAccessPermission])
def health_subjects(request):
    """Bounded, minimized resident lookup for authorized health staff only."""
    raw_query = request.query_params.get("q", "").strip()
    if len(raw_query) < 2:
        return Response(
            {"detail": "Enter at least 2 characters to search residents."},
            status=400,
        )
    if len(raw_query) > 100:
        return Response({"detail": "Search query is too long."}, status=400)

    queryset = Resident.objects.filter(is_archived=False, is_active=True)
    for token in raw_query.split():
        queryset = queryset.filter(
            Q(reference__icontains=token)
            | Q(given_name__icontains=token)
            | Q(middle_name__icontains=token)
            | Q(family_name__icontains=token)
        )

    rows = list(
        queryset.order_by("family_name", "given_name", "reference")[: MAX_SUBJECT_RESULTS + 1]
    )
    truncated = len(rows) > MAX_SUBJECT_RESULTS
    return Response(
        {
            "results": HealthSubjectSerializer(rows[:MAX_SUBJECT_RESULTS], many=True).data,
            "truncated": truncated,
        }
    )


class HealthAssessmentSerializer(serializers.ModelSerializer):
    person_reference = serializers.CharField(source="person.reference", read_only=True)
    person_name = serializers.SerializerMethodField()
    created_by_username = serializers.CharField(
        source="created_by.username", read_only=True, default=None
    )

    class Meta:
        model = HealthAssessment
        fields = (
            "id",
            "person",
            "person_reference",
            "person_name",
            "assessment_date",
            "pregnancy_notes",
            "family_planning_notes",
            "tb_screening_notes",
            "other_health_notes",
            "created_at",
            "created_by",
            "created_by_username",
        )
        read_only_fields = (
            "id",
            "person_reference",
            "person_name",
            "created_at",
            "created_by",
            "created_by_username",
        )

    def get_person_name(self, obj: HealthAssessment) -> str:
        parts = [
            obj.person.given_name,
            obj.person.middle_name,
            obj.person.family_name,
            obj.person.suffix,
        ]
        return " ".join(part.strip() for part in parts if part and part.strip())

    def validate_assessment_date(self, value):
        if value > timezone.localdate():
            raise serializers.ValidationError("Assessment date cannot be in the future.")
        return value


class HealthAssessmentViewSet(
    mixins.CreateModelMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = (HealthAccessPermission,)
    serializer_class = HealthAssessmentSerializer
    queryset = HealthAssessment.objects.select_related("person", "created_by").all()
    filterset_fields = ("person", "assessment_date")
    http_method_names = ("get", "post", "head", "options")

    @transaction.atomic
    def perform_create(self, serializer):
        assessment = serializer.save(created_by=self.request.user)
        record_event(action="health.assessment.create", target=assessment, actor=self.request.user)
