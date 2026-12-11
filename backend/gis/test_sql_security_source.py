"""Static security checks for the corrective GIS migration."""

import ast
import re
from pathlib import Path

import pytest

MIGRATIONS = Path(__file__).parent / "migrations"

ORIGINAL = MIGRATIONS / "0002_boundary_validation_evidence.sql"
ORIGINAL_REVERSE = MIGRATIONS / "0002_boundary_validation_evidence.reverse.sql"

CORRECTIVE = MIGRATIONS / "0004_harden_gis_database_guards.sql"
CORRECTIVE_MIGRATION = MIGRATIONS / "0004_harden_gis_database_guards.py"


@pytest.fixture
def forward_sql():
    return CORRECTIVE.read_text(encoding="utf-8")


def test_all_functions_have_fixed_search_paths(forward_sql):
    declarations = re.findall(
        r"CREATE OR REPLACE FUNCTION public\.bims_gis_\w+\(.*?AS \$fn\$",
        forward_sql,
        flags=re.DOTALL,
    )

    assert len(declarations) == 10

    for declaration in declarations:
        assert "SET search_path = pg_catalog, public, pg_temp" in declaration


def test_all_functions_use_invoker_security(forward_sql):
    assert forward_sql.count("SECURITY INVOKER") == 10
    assert "SECURITY DEFINER" not in forward_sql


@pytest.mark.parametrize(
    "table",
    [
        "gis_boundaryversion",
        "gis_boundaryselection",
        "gis_boundaryactivation",
        "gis_housinglocation",
        "households_housingunit",
        "accounts_user",
        "accounts_user_groups",
        "accounts_user_user_permissions",
        "auth_group",
        "auth_group_permissions",
        "auth_permission",
        "django_content_type",
        "audit_auditevent",
    ],
)
def test_application_table_references_are_qualified(forward_sql, table):
    assert f"public.{table}" in forward_sql

    pattern = (
        rf"\b(?:FROM|JOIN|ON|TABLE)\s+"
        rf"{re.escape(table)}\b"
    )

    assert not re.search(
        pattern,
        forward_sql,
        flags=re.IGNORECASE,
    )


@pytest.mark.parametrize(
    "function",
    [
        "ST_AsEWKB",
        "ST_DumpPoints",
        "ST_X",
        "ST_Y",
    ],
)
def test_spatial_functions_are_qualified(forward_sql, function):
    assert f"public.{function}(" in forward_sql

    assert not re.search(
        rf"(?<![\w.]){function}\(",
        forward_sql,
    )


def test_original_geometry_constraint_is_preserved():
    sql = ORIGINAL.read_text(encoding="utf-8")

    assert "boundary_geometry_valid" in sql
    assert "ST_SRID(geometry) = 4326" in sql
    assert "ST_NDims(geometry) = 2" in sql
    assert "GeometryType(geometry) = 'MULTIPOLYGON'" in sql
    assert "NOT ST_IsEmpty(geometry)" in sql
    assert "ST_IsValid(geometry)" in sql


def test_audit_table_has_truncation_guard(forward_sql):
    assert re.search(
        r"CREATE TRIGGER gis_audit_no_truncate\s+"
        r"BEFORE TRUNCATE ON public\.audit_auditevent\s+"
        r"FOR EACH STATEMENT\s+"
        r"EXECUTE FUNCTION public\.bims_gis_no_truncate\(\)",
        forward_sql,
    )


def test_trigger_table_identity_strings_are_preserved(forward_sql):
    assert "TG_TABLE_NAME = 'gis_boundaryversion'" in forward_sql
    assert "TG_TABLE_NAME = 'gis_boundaryactivation'" in forward_sql
    assert "replace(TG_TABLE_NAME,'gis_','gis.')" in forward_sql


def test_corrective_function_set_matches_original(forward_sql):
    original_sql = ORIGINAL.read_text(encoding="utf-8")

    original_functions = set(
        re.findall(
            r"CREATE FUNCTION (bims_gis_\w+)\(",
            original_sql,
        )
    )

    replacement_functions = set(
        re.findall(
            r"CREATE OR REPLACE FUNCTION public\.(bims_gis_\w+)\(",
            forward_sql,
        )
    )

    assert len(original_functions) == 10
    assert original_functions == replacement_functions


def test_original_reverse_function_set_matches():
    original_sql = ORIGINAL.read_text(encoding="utf-8")
    reverse_sql = ORIGINAL_REVERSE.read_text(encoding="utf-8")

    created = set(
        re.findall(
            r"CREATE FUNCTION (bims_gis_\w+)\(",
            original_sql,
        )
    )

    removed = set(
        re.findall(
            r"DROP FUNCTION (bims_gis_\w+)\(",
            reverse_sql,
        )
    )

    assert len(created) == 10
    assert created == removed


@pytest.mark.parametrize(
    "statement",
    [
        "DROP TABLE",
        "CREATE TABLE",
        "DROP FUNCTION",
        "ALTER TABLE",
        "TRUNCATE TABLE",
        "DELETE FROM",
        "CASCADE",
    ],
)
def test_corrective_migration_preserves_tables_and_history(
    forward_sql,
    statement,
):
    assert statement not in forward_sql.upper()


def test_corrective_migration_is_atomic_and_irreversible():
    tree = ast.parse(CORRECTIVE_MIGRATION.read_text(encoding="utf-8"))

    migration = next(
        node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == "Migration"
    )

    assignments = {
        node.targets[0].id: node.value
        for node in migration.body
        if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name)
    }

    assert ast.literal_eval(assignments["atomic"]) is True

    assert ast.literal_eval(assignments["dependencies"]) == [
        ("gis", "0003_normalize_gis_model_state"),
    ]

    operations = assignments["operations"].elts

    assert len(operations) == 1

    operation = operations[0]

    assert operation.func.attr == "RunSQL"

    arguments = {keyword.arg: keyword.value for keyword in operation.keywords}

    assert ast.literal_eval(arguments["reverse_sql"]) is None


def test_validation_trigger_attachment_is_preserved(forward_sql):
    original_sql = ORIGINAL.read_text(encoding="utf-8")

    normalized_original = " ".join(original_sql.split())
    normalized_corrective = " ".join(forward_sql.split())

    expected_trigger = (
        "CREATE TRIGGER validation_guard "
        "BEFORE INSERT OR UPDATE OR DELETE ON "
        "gis_locationgeographicvalidation "
        "FOR EACH ROW EXECUTE FUNCTION "
        "bims_gis_validation_guard();"
    )

    assert expected_trigger in normalized_original

    assert (
        "CREATE OR REPLACE FUNCTION public.bims_gis_validation_guard()"
    ) in normalized_corrective

    assert "DROP TRIGGER validation_guard" not in normalized_corrective
    assert "DROP TRIGGER IF EXISTS validation_guard" not in normalized_corrective
