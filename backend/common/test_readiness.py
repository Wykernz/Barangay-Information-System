"""Readiness is authenticated and never discloses database details."""

from unittest.mock import MagicMock, patch

from django.db import DatabaseError
from rest_framework.test import APIRequestFactory, force_authenticate

from common.readiness import readiness


def request_for(user=None):
    request = APIRequestFactory().get("/api/v1/readiness/")
    if user is not None:
        force_authenticate(request, user=user)
    return request


def test_readiness_requires_a_staff_session():
    assert readiness(request_for()).status_code == 403


def test_readiness_checks_primary_database_without_record_data():
    user = MagicMock(is_authenticated=True)
    cursor = MagicMock()
    with patch("common.readiness.connection.cursor") as cursor_factory:
        cursor_factory.return_value.__enter__.return_value = cursor
        response = readiness(request_for(user))
    assert response.status_code == 200
    assert response.data == {"status": "ready"}
    cursor.execute.assert_called_once_with("SELECT 1")


def test_readiness_hides_database_failure_details():
    user = MagicMock(is_authenticated=True)
    with patch("common.readiness.connection.cursor", side_effect=DatabaseError("secret host")):
        response = readiness(request_for(user))
    assert response.status_code == 503
    assert response.data == {"status": "unavailable"}
