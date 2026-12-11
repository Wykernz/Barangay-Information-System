"""Source drift and rollback-unit checks, not native migration execution."""

import ast
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from django.db.migrations.exceptions import IrreversibleError

GIS = Path(__file__).parent
MIGRATION = GIS / "migrations/0002_boundary_validation_evidence.py"


def parsed(path):
    return ast.parse(path.read_text(encoding="utf-8"))


def dump(node):
    return ast.dump(node, include_attributes=False)


def test_frozen_migration_fields_options_and_helpers_match_source():
    """Compare real source ASTs without loading or replacing a GIS library."""
    model_tree = parsed(GIS / "boundary_models.py")
    migration_tree = parsed(MIGRATION)
    source_models = {}
    for model in (n for n in model_tree.body if isinstance(n, ast.ClassDef)):
        fields = {
            n.targets[0].id: dump(n.value)
            for n in model.body
            if isinstance(n, ast.Assign) and isinstance(n.value, ast.Call)
        }
        meta = next(n for n in model.body if isinstance(n, ast.ClassDef) and n.name == "Meta")
        options = {n.targets[0].id: dump(n.value) for n in meta.body if isinstance(n, ast.Assign)}
        source_models[model.name] = fields, options
    frozen = {}
    for node in ast.walk(migration_tree):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "CreateModel"
        ):
            kwargs = {k.arg: k.value for k in node.keywords}
            fields = {item.elts[0].value: dump(item.elts[1]) for item in kwargs["fields"].elts}
            options = {
                k.value: dump(v) for k, v in zip(kwargs["options"].keys, kwargs["options"].values)
            }
            frozen[kwargs["name"].value] = fields, options
    assert set(frozen) == {
        "BoundaryVersion",
        "BoundarySelection",
        "BoundaryActivation",
        "LocationGeographicValidation",
    }
    assert frozen == source_models
    for name in ("metric", "nonblank"):
        source = next(
            n for n in model_tree.body if isinstance(n, ast.FunctionDef) and n.name == name
        )
        snapshot = next(
            n for n in migration_tree.body if isinstance(n, ast.FunctionDef) and n.name == name
        )
        assert dump(source) == dump(snapshot)


def test_migration_operations_are_additive_and_reverse_guard_runs_first():
    migration = next(n for n in parsed(MIGRATION).body if isinstance(n, ast.ClassDef))
    operations = next(
        n.value
        for n in migration.body
        if isinstance(n, ast.Assign) and n.targets[0].id == "operations"
    )
    assert [n.func.attr for n in operations.elts] == ["CreateModel"] * 4 + ["RunSQL", "RunPython"]
    last = operations.elts[-1]
    assert next(k.value.id for k in last.keywords if k.arg == "reverse_code") == "guard_reverse"
    assert all(
        "HousingLocation" != k.value.value
        for n in operations.elts[:4]
        for k in n.keywords
        if k.arg == "name"
    )


def reverse_guard():
    function = next(
        n
        for n in parsed(MIGRATION).body
        if isinstance(n, ast.FunctionDef) and n.name == "guard_reverse"
    )
    namespace = {"IrreversibleError": IrreversibleError}
    exec(compile(ast.Module(body=[function], type_ignores=[]), str(MIGRATION), "exec"), namespace)
    return namespace["guard_reverse"]


@pytest.mark.parametrize("populated", range(4))
def test_reverse_guard_refuses_any_protected_table_before_dropping_guards(populated):
    cursor = MagicMock()
    cursor.fetchone.side_effect = [(False,)] * populated + [(True,)]
    schema = SimpleNamespace(connection=SimpleNamespace(cursor=MagicMock()))
    schema.connection.cursor.return_value.__enter__.return_value = cursor
    with pytest.raises(IrreversibleError, match="Protected GIS history"):
        reverse_guard()(None, schema)
    assert cursor.execute.call_args_list[0].args[0].endswith("IN ACCESS EXCLUSIVE MODE")
    assert not any("DROP" in call.args[0] for call in cursor.execute.call_args_list)


def test_empty_reverse_checks_all_tables_under_one_lock():
    cursor = MagicMock()
    cursor.fetchone.return_value = (False,)
    schema = SimpleNamespace(connection=SimpleNamespace(cursor=MagicMock()))
    schema.connection.cursor.return_value.__enter__.return_value = cursor
    reverse_guard()(None, schema)
    assert cursor.fetchone.call_count == 4


def test_reverse_sql_removes_only_owned_triggers_and_functions():
    sql = MIGRATION.with_suffix(".sql").read_text()
    reverse = MIGRATION.with_suffix(".reverse.sql").read_text()
    import re

    functions = re.findall(r"CREATE FUNCTION (bims_gis_\w+)\(", sql)
    assert set(functions) == set(re.findall(r"DROP FUNCTION (bims_gis_\w+)\(", reverse))
    assert "CASCADE" not in reverse
    assert "DELETE FROM" not in reverse
    assert "DROP TABLE" not in reverse


def test_all_source_files_compile_without_native_imports():
    for name in (
        "boundary_models.py",
        "migrations/0002_boundary_validation_evidence.py",
        "test_boundary_integrity.py",
    ):
        path = GIS / name
        compile(path.read_text(), str(path), "exec")
