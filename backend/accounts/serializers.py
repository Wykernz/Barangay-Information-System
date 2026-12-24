from rest_framework import serializers


class StaffSessionSerializer(serializers.Serializer):
    managed = serializers.BooleanField(read_only=True)
    password_change_required = serializers.BooleanField(read_only=True)
    username = serializers.CharField(max_length=150, read_only=True)
    display_name = serializers.CharField(read_only=True)
    health_only = serializers.BooleanField(read_only=True)
    role = serializers.CharField(read_only=True, allow_null=True)
    authorization_revision = serializers.CharField(
        read_only=True,
        allow_null=True,
    )
