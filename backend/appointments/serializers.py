from rest_framework import serializers

from profiling.models import Resident

from .models import (
    Appointment,
    AppointmentService,
    AppointmentStatusHistory,
    ServiceClosure,
    ServiceOperatingHour,
)


class AppointmentServiceSerializer(serializers.ModelSerializer):
    class Meta:
        model = AppointmentService
        fields = (
            "id",
            "name",
            "description",
            "duration_minutes",
            "capacity_per_slot",
            "is_active",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")


class ServiceOperatingHourSerializer(serializers.ModelSerializer):
    class Meta:
        model = ServiceOperatingHour
        fields = (
            "id",
            "service",
            "day_of_week",
            "opens_at",
            "closes_at",
            "is_active",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")

    def validate(self, attrs):
        opens_at = attrs.get("opens_at", getattr(self.instance, "opens_at", None))
        closes_at = attrs.get("closes_at", getattr(self.instance, "closes_at", None))
        if opens_at and closes_at and closes_at <= opens_at:
            raise serializers.ValidationError({"closes_at": "Closing time must follow opening."})
        return attrs


class ServiceClosureSerializer(serializers.ModelSerializer):
    class Meta:
        model = ServiceClosure
        fields = (
            "id",
            "service",
            "closed_on",
            "reason",
            "is_active",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")


class AppointmentStatusHistorySerializer(serializers.ModelSerializer):
    actor_username = serializers.CharField(source="actor.username", read_only=True, default=None)

    class Meta:
        model = AppointmentStatusHistory
        fields = (
            "id",
            "appointment",
            "previous_status",
            "new_status",
            "reason",
            "actor",
            "actor_username",
            "previous_start",
            "previous_end",
            "new_start",
            "new_end",
            "created_at",
        )
        read_only_fields = fields


class AppointmentSerializer(serializers.ModelSerializer):
    service_name = serializers.CharField(source="service.name", read_only=True)
    resident_reference = serializers.CharField(
        source="resident.reference", read_only=True, default=None
    )

    class Meta:
        model = Appointment
        fields = (
            "id",
            "reference",
            "service",
            "service_name",
            "resident",
            "resident_reference",
            "visitor_name",
            "purpose",
            "scheduled_start",
            "scheduled_end",
            "status",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id",
            "reference",
            "service_name",
            "resident_reference",
            "status",
            "created_at",
            "updated_at",
        )

    def validate(self, attrs):
        resident = attrs.get("resident", getattr(self.instance, "resident", None))
        visitor_name = attrs.get("visitor_name", getattr(self.instance, "visitor_name", ""))
        if resident is None and not str(visitor_name).strip():
            raise serializers.ValidationError(
                {"visitor_name": "Select a resident or enter a visitor name."}
            )
        start = attrs.get("scheduled_start", getattr(self.instance, "scheduled_start", None))
        end = attrs.get("scheduled_end", getattr(self.instance, "scheduled_end", None))
        if start and end and end <= start:
            raise serializers.ValidationError(
                {"scheduled_end": "End time must be after start time."}
            )
        return attrs


class AppointmentCreateSerializer(serializers.Serializer):
    service = serializers.PrimaryKeyRelatedField(
        queryset=AppointmentService.objects.filter(is_active=True)
    )
    resident = serializers.PrimaryKeyRelatedField(
        queryset=Resident.objects.filter(is_archived=False), required=False, allow_null=True
    )
    visitor_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    purpose = serializers.CharField(max_length=500, required=False, allow_blank=True)
    scheduled_start = serializers.DateTimeField()
    scheduled_end = serializers.DateTimeField()

    def validate(self, attrs):
        if attrs.get("resident") is None and not attrs.get("visitor_name", "").strip():
            raise serializers.ValidationError(
                {"visitor_name": "Select a resident or enter a visitor name."}
            )
        if attrs["scheduled_end"] <= attrs["scheduled_start"]:
            raise serializers.ValidationError(
                {"scheduled_end": "End time must be after start time."}
            )
        return attrs


class AppointmentTransitionSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")


class AppointmentRescheduleSerializer(serializers.Serializer):
    scheduled_start = serializers.DateTimeField()
    scheduled_end = serializers.DateTimeField()
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")

    def validate(self, attrs):
        if attrs["scheduled_end"] <= attrs["scheduled_start"]:
            raise serializers.ValidationError(
                {"scheduled_end": "End time must be after start time."}
            )
        return attrs
