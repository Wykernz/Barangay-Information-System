from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from common.permissions import StrictModelPermissions

from .lifecycle import (
    archive_housing_unit,
    delete_housing_unit,
    restore_housing_unit,
)
from .models import Family, Household, HouseholdMembership, HouseholdOccupancy, HousingUnit
from .serializers import (
    EffectiveDateSerializer,
    FamilyAssignmentSerializer,
    FamilySerializer,
    HouseholdMembershipSerializer,
    HouseholdMoveResultSerializer,
    HouseholdMoveSerializer,
    HouseholdOccupancySerializer,
    HouseholdSerializer,
    HousingUnitSerializer,
    MembershipAssignmentSerializer,
    MembershipTransferResultSerializer,
    MembershipTransferSerializer,
)
from .services import (
    HouseholdWorkflowError,
    assign_resident,
    end_membership,
    membership_for_update,
    move_household,
    occupancy_for_update,
    reassign_family,
    transfer_resident,
)


def require_permissions(user, *permissions):
    if not user.has_perms(permissions):
        raise PermissionDenied("This household workflow is not permitted for this account.")


def workflow_error(error):
    return Response({"detail": str(error)}, status=status.HTTP_409_CONFLICT)


class RecordedByViewSet(viewsets.ModelViewSet):
    permission_classes = (StrictModelPermissions,)
    http_method_names = ("get", "post", "patch", "head", "options")

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)


class HouseholdViewSet(RecordedByViewSet):
    @transaction.atomic
    def perform_create(self, serializer):
        household = serializer.save(created_by=self.request.user)
        Family.objects.create(household=household, label="Family 1", created_by=self.request.user)

    serializer_class = HouseholdSerializer
    filterset_fields = ("is_active",)
    search_fields = ("reference", "label", "address_text", "purok_sitio")
    ordering_fields = ("label", "created_at", "updated_at")
    ordering = ("label",)

    def get_queryset(self):
        today = timezone.localdate()
        currently_effective = Q(memberships__valid_from__lte=today) & (
            Q(memberships__valid_to__isnull=True) | Q(memberships__valid_to__gte=today)
        )
        return Household.objects.annotate(
            active_member_count=Count("memberships", filter=currently_effective, distinct=True)
        )

    @extend_schema(
        request=MembershipAssignmentSerializer,
        responses={201: HouseholdMembershipSerializer},
    )
    @action(
        detail=True,
        methods=("post",),
        url_path="members",
        permission_classes=(IsAuthenticated,),
    )
    def add_member(self, request, pk=None):
        require_permissions(
            request.user,
            "households.add_householdmembership",
            "households.view_household",
            "profiling.view_resident",
        )
        household = self.get_object()
        serializer = MembershipAssignmentSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            membership = assign_resident(
                actor=request.user, household=household, **serializer.validated_data
            )
        except HouseholdWorkflowError as error:
            return workflow_error(error)
        return Response(
            HouseholdMembershipSerializer(membership).data,
            status=status.HTTP_201_CREATED,
        )

    @extend_schema(request=HouseholdMoveSerializer, responses=HouseholdMoveResultSerializer)
    @action(
        detail=True,
        methods=("post",),
        url_path="move",
        permission_classes=(IsAuthenticated,),
    )
    def move(self, request, pk=None):
        require_permissions(
            request.user,
            "households.add_householdoccupancy",
            "households.change_householdoccupancy",
            "households.view_household",
        )
        household = self.get_object()
        serializer = HouseholdMoveSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            ended, created = move_household(
                actor=request.user, household=household, **serializer.validated_data
            )
        except HouseholdWorkflowError as error:
            return workflow_error(error)
        return Response(
            {
                "ended_occupancy": (HouseholdOccupancySerializer(ended).data if ended else None),
                "created_occupancy": HouseholdOccupancySerializer(created).data,
            }
        )


class FamilyViewSet(RecordedByViewSet):
    serializer_class = FamilySerializer
    queryset = Family.objects.select_related("household")
    filterset_fields = ("household", "is_active")
    search_fields = ("label", "household__label", "household__reference")
    ordering_fields = ("label", "created_at")


class HousingUnitViewSet(RecordedByViewSet):
    http_method_names = ("get", "post", "patch", "delete", "head", "options")

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        return super().update(request, *args, **kwargs)

    def get_queryset(self):
        queryset = super().get_queryset()

        if self.action in ("update", "partial_update"):
            return queryset.select_for_update()

        return queryset

    def destroy(self, request, *args, **kwargs):
        unit = self.get_object()

        delete_housing_unit(
            actor=request.user,
            unit_id=unit.pk,
        )

        return Response(status=status.HTTP_204_NO_CONTENT)

    @extend_schema(request=None, responses=HousingUnitSerializer)
    @action(
        detail=True,
        methods=("post",),
        permission_classes=(IsAuthenticated,),
    )
    def archive(self, request, pk=None):
        require_permissions(
            request.user,
            "households.view_housingunit",
            "households.change_housingunit",
        )

        unit = archive_housing_unit(
            actor=request.user,
            unit_id=self.get_object().pk,
        )

        return Response(self.get_serializer(unit).data)

    @extend_schema(request=None, responses=HousingUnitSerializer)
    @action(
        detail=True,
        methods=("post",),
        permission_classes=(IsAuthenticated,),
    )
    def restore(self, request, pk=None):
        require_permissions(
            request.user,
            "households.view_housingunit",
            "households.change_housingunit",
        )

        unit = restore_housing_unit(
            actor=request.user,
            unit_id=self.get_object().pk,
        )

        return Response(self.get_serializer(unit).data)

    serializer_class = HousingUnitSerializer
    queryset = HousingUnit.objects.all()
    filterset_fields = ("is_active", "building_use")
    search_fields = (
        "reference",
        "label",
        "house_number",
        "address_text",
        "purok_sitio",
        "property_type",
    )
    ordering_fields = ("label", "created_at", "updated_at")
    ordering = ("label",)


class HistoricalPeriodViewSet(RecordedByViewSet):
    """Serialize period edits so validation sees the latest committed end date."""

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        return super().update(request, *args, **kwargs)

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action in ("update", "partial_update"):
            return queryset.select_for_update(of=("self",))
        return queryset


class HouseholdMembershipViewSet(HistoricalPeriodViewSet):
    def get_queryset(self):
        if self.action in ("update", "partial_update"):
            # Never take the child lock before the stable resident lock.
            return self.queryset.all()
        return super().get_queryset()

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        membership = self.get_object()  # Preserve filtering and object permissions.
        try:
            with membership_for_update(membership=membership) as locked:
                serializer = self.get_serializer(locked, data=request.data, partial=partial)
                serializer.is_valid(raise_exception=True)
                self.perform_update(serializer)
                return Response(serializer.data)
        except HouseholdWorkflowError as error:
            return workflow_error(error)

    @extend_schema(request=FamilyAssignmentSerializer, responses=MembershipTransferResultSerializer)
    @action(
        detail=True, methods=("post",), url_path="family", permission_classes=(IsAuthenticated,)
    )
    def family(self, request, pk=None):
        require_permissions(
            request.user,
            "households.change_householdmembership",
            "households.add_householdmembership",
            "households.view_family",
            "households.view_householdmembership",
        )
        serializer = FamilyAssignmentSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            ended, created = reassign_family(
                actor=request.user, membership=self.get_object(), **serializer.validated_data
            )
        except HouseholdWorkflowError as error:
            return workflow_error(error)
        return Response(
            {
                "ended_membership": self.get_serializer(ended).data,
                "created_membership": self.get_serializer(created).data,
            }
        )

    serializer_class = HouseholdMembershipSerializer
    queryset = HouseholdMembership.objects.select_related("resident", "household")
    filterset_fields = ("resident", "household", "relationship", "is_head", "valid_to")
    ordering_fields = ("valid_from", "valid_to", "created_at")
    ordering = ("-valid_from",)

    def create(self, request, *args, **kwargs):
        return Response(
            {"detail": "Assign residents through a household's members action."},
            status=status.HTTP_405_METHOD_NOT_ALLOWED,
        )

    @extend_schema(request=EffectiveDateSerializer, responses=HouseholdMembershipSerializer)
    @action(
        detail=True,
        methods=("post",),
        url_path="end",
        permission_classes=(IsAuthenticated,),
    )
    def end(self, request, pk=None):
        require_permissions(request.user, "households.change_householdmembership")
        serializer = EffectiveDateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            membership = end_membership(
                actor=request.user,
                membership=self.get_object(),
                **serializer.validated_data,
            )
        except HouseholdWorkflowError as error:
            return workflow_error(error)
        return Response(self.get_serializer(membership).data)

    @extend_schema(
        request=MembershipTransferSerializer,
        responses={200: MembershipTransferResultSerializer},
    )
    @action(
        detail=True,
        methods=("post",),
        url_path="transfer",
        permission_classes=(IsAuthenticated,),
    )
    def transfer(self, request, pk=None):
        require_permissions(
            request.user,
            "households.add_householdmembership",
            "households.change_householdmembership",
            "households.view_household",
        )
        serializer = MembershipTransferSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            ended, created = transfer_resident(
                actor=request.user,
                membership=self.get_object(),
                **serializer.validated_data,
            )
        except HouseholdWorkflowError as error:
            return workflow_error(error)
        return Response(
            {
                "ended_membership": self.get_serializer(ended).data,
                "created_membership": self.get_serializer(created).data,
            }
        )


class HouseholdOccupancyViewSet(HistoricalPeriodViewSet):
    def get_queryset(self):
        if self.action in ("update", "partial_update"):
            # Acquire the household lock before any occupancy row lock.
            return self.queryset.all()
        return super().get_queryset()

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        occupancy = self.get_object()

        try:
            with occupancy_for_update(occupancy=occupancy) as locked:
                serializer = self.get_serializer(
                    locked,
                    data=request.data,
                    partial=partial,
                )
                serializer.is_valid(raise_exception=True)
                self.perform_update(serializer)
                return Response(serializer.data)
        except HouseholdWorkflowError as error:
            return workflow_error(error)

    serializer_class = HouseholdOccupancySerializer
    queryset = HouseholdOccupancy.objects.select_related("household", "housing_unit")
    filterset_fields = ("household", "housing_unit", "valid_to")
    ordering_fields = ("valid_from", "valid_to", "created_at")
    ordering = ("-valid_from",)

    def create(self, request, *args, **kwargs):
        return Response(
            {"detail": "Move a household through its move action."},
            status=status.HTTP_405_METHOD_NOT_ALLOWED,
        )
