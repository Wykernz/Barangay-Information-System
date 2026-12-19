"""CSRF-protected, throttled password change endpoint."""

from django.core.exceptions import ValidationError as DjangoValidationError
from django.utils.decorators import method_decorator
from django.views.decorators.debug import sensitive_post_parameters, sensitive_variables
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from common.rate_limits import Budget, LimiterUnavailable, consume, rejection

from .admin_api import StrictInputSerializer
from .credentials import change_password


class PasswordChangeSerializer(StrictInputSerializer):
    current_password = serializers.CharField(
        max_length=1024, trim_whitespace=False, write_only=True
    )
    new_password = serializers.CharField(max_length=1024, trim_whitespace=False, write_only=True)
    confirmation = serializers.CharField(max_length=1024, trim_whitespace=False, write_only=True)


class PasswordChangeResponseSerializer(serializers.Serializer):
    detail = serializers.CharField()


@method_decorator(sensitive_post_parameters(), name="dispatch")
class PasswordChangeView(APIView):
    @extend_schema(request=PasswordChangeSerializer, responses=PasswordChangeResponseSerializer)
    @sensitive_variables()
    def post(self, request):
        try:
            wait = consume(
                [
                    Budget("password_change_account", str(request.user.pk)),
                    Budget("password_change_ip", request.rate_limit_ip),
                ]
            )
        except LimiterUnavailable:
            return rejection()
        if wait:
            return rejection(wait)
        serializer = PasswordChangeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        values = serializer.validated_data
        if values["new_password"] != values["confirmation"]:
            return Response({"detail": "Passwords do not match."}, status=400)
        try:
            change_password(
                request=request,
                current_password=values["current_password"],
                new_password=values["new_password"],
            )
        except DjangoValidationError as error:
            return Response({"detail": error.messages}, status=400)
        return Response({"detail": "Password changed. Previous sessions invalidated."})
