"""Synthetic byte-buffer/static planning tests; no native execution or fake GIS modules."""

import struct
import zipfile

import pytest
from gis_acceptance_plan import acceptance_plan
from inspect_gis_archive import inspect_archive, member_path, pe_metadata


def synthetic_pe(*, plus=True):
    """Minimal inert PE metadata fixture, not a loadable DLL or a GIS implementation."""
    data = bytearray(2048)
    data[:2] = b"MZ"
    struct.pack_into("<I", data, 60, 128)
    data[128:132] = b"PE\0\0"
    struct.pack_into("<HH", data, 132, 0x8664 if plus else 0x14C, 1)
    size = 240 if plus else 224
    struct.pack_into("<H", data, 148, size)
    optional = 152
    struct.pack_into("<H", data, optional, 0x20B if plus else 0x10B)
    directory = optional + (112 if plus else 96)
    struct.pack_into("<I", data, directory - 4, 16)
    struct.pack_into("<II", data, directory + 8, 0x1000, 40)
    struct.pack_into("<II", data, directory + 16, 0x1200, 64)
    struct.pack_into("<IIII", data, optional + size + 8, 1536, 0x1000, 1536, 512)
    struct.pack_into("<5I", data, 512, 1, 0, 0, 0x1100, 0)
    data[768:783] = b"dependency.dll\0"
    struct.pack_into("<IIII", data, 1024, 0xFEEF04BD, 0x10000, (3 << 16) + 10, 3 << 16)
    return data


@pytest.mark.parametrize("plus", [True, False])
def test_pe_import_and_declared_version_without_loading(plus):
    result = pe_metadata(synthetic_pe(plus=plus))
    assert result["bits"] == (64 if plus else 32)
    assert result["imports"] == ["dependency.dll"]
    assert result["declared_file_versions"] == ["3.10.3.0"]
    assert result["certificate_table_present"] is False
    assert result["authenticode_verified"] is False


@pytest.mark.parametrize("payload", [b"", b"MZ", b"not executable", b"MZ" + bytes(100)])
def test_malformed_pe_is_rejected(payload):
    with pytest.raises(ValueError):
        pe_metadata(payload)


def test_import_rva_outside_file_is_rejected():
    data = synthetic_pe()
    struct.pack_into("<I", data, 524, 0xFFFFFF00)
    with pytest.raises(ValueError, match="RVA"):
        pe_metadata(data)


def test_certificate_table_is_not_signature_verification():
    data = synthetic_pe()
    struct.pack_into("<II", data, 152 + 112 + 4 * 8, 1500, 8)
    result = pe_metadata(data)
    assert result["certificate_table_present"] is True
    assert result["authenticode_verified"] is False


@pytest.mark.parametrize(
    "name",
    [
        "../file.dll",
        "/file.dll",
        "C:/file.dll",
        "root/../file.dll",
        "root\\..\\file.dll",
    ],
)
def test_unsafe_archive_paths_rejected(name):
    with pytest.raises(ValueError, match="Unsafe"):
        member_path(name)


def test_archive_inspection_does_not_extract_even_on_invalid_input(tmp_path):
    archive = tmp_path / "fixture.zip"
    with zipfile.ZipFile(archive, "w") as output:
        output.writestr("../escape.dll", b"inert bytes")
    with pytest.raises(ValueError):
        inspect_archive(archive, tmp_path / "nonexistent-postgres")
    assert {item.name for item in tmp_path.iterdir()} == {"fixture.zip"}


def test_plan_covers_every_stage_and_creates_no_runtime(tmp_path):
    target = tmp_path / ".local/native/fixture"
    plan = acceptance_plan(tmp_path, target)
    assert not target.exists()
    assert plan["status"] == "PLAN_ONLY_NOT_EXECUTED"
    assert len(plan["stages"]) == 15
    assert all(stage["approval_required"] for stage in plan["stages"])
    assert [stage["id"] for stage in plan["stages"]] == [
        "provenance",
        "gdal",
        "geos",
        "proj",
        "postgres",
        "extension",
        "versions",
        "django",
        "state",
        "sql",
        "forward",
        "triggers",
        "reverse",
        "restricted-role",
        "regression",
    ]


@pytest.mark.parametrize("relative", ["outside", ".local", ".local/../../outside"])
def test_plan_rejects_nonisolated_target(tmp_path, relative):
    with pytest.raises(ValueError, match=".local"):
        acceptance_plan(tmp_path, tmp_path / relative)
