"""Real PostgreSQL scalar semantics in the isolated suite, without GIS/schema DDL."""

from decimal import Decimal

import pytest
from django.db import connection

pytestmark = pytest.mark.django_db


@pytest.mark.parametrize(
    ("value", "valid"),
    [
        (None, False),
        (Decimal("NaN"), False),
        (Decimal("Infinity"), False),
        (Decimal("-Infinity"), False),
        (Decimal("-1"), False),
        (Decimal("0"), True),
        (Decimal("0.01"), True),
        (Decimal("1e20"), False),
    ],
)
def test_postgresql_finite_numeric_predicate(value, valid):
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT (%s::numeric IS NOT NULL AND %s::numeric >= 0 "
            "AND %s::numeric < 100000000000000000000::numeric)",
            [value] * 3,
        )
        assert cursor.fetchone()[0] is valid


def test_nullable_check_needs_explicit_null_handling():
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT NULL::numeric >= 0, (NULL::numeric IS NOT NULL AND NULL::numeric >= 0)"
        )
        assert cursor.fetchone() == (None, False)


def test_postgresql_typmod_rounds_before_a_row_trigger_can_inspect_input():
    with connection.cursor() as cursor:
        cursor.execute("SELECT %s::numeric(40,20)", [Decimal("1e-21")])
        assert cursor.fetchone()[0] == 0
