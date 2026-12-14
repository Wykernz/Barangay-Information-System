"""Read ZIP/PE metadata without extraction, DLL loading, subprocesses or database access."""

import argparse
import hashlib
import json
import re
import struct
import zipfile
from pathlib import Path, PurePosixPath

MAX_MEMBER_BYTES = 128 * 1024 * 1024
MAX_TOTAL_BYTES = 1024 * 1024 * 1024


def pe_metadata(data: bytes) -> dict:
    """Parse declared imports and fixed version resources; do not authenticate code.

    Import lists cannot detect arbitrary dynamic LoadLibrary calls. Certificate
    presence is not Authenticode verification. Malformed input raises ValueError.
    """

    def unpack(fmt: str, offset: int) -> tuple:
        if offset < 0 or offset + struct.calcsize(fmt) > len(data):
            raise ValueError("Truncated PE data")
        return struct.unpack_from(fmt, data, offset)

    if data[:2] != b"MZ":
        raise ValueError("Not a PE executable")
    header = unpack("<I", 60)[0]
    if data[header : header + 4] != b"PE\0\0":
        raise ValueError("Missing PE signature")
    machine, count = unpack("<HH", header + 4)
    optional_size = unpack("<H", header + 20)[0]
    optional = header + 24
    magic = unpack("<H", optional)[0]
    if magic not in (0x10B, 0x20B):
        raise ValueError("Unsupported PE optional header")
    directory = optional + (112 if magic == 0x20B else 96)
    directory_count = unpack("<I", directory - 4)[0]
    image_base = unpack(
        "<Q" if magic == 0x20B else "<I", optional + (24 if magic == 0x20B else 28)
    )[0]
    sections = []
    for index in range(count):
        start = optional + optional_size + index * 40
        virtual_size, address, raw_size, raw_offset = unpack("<IIII", start + 8)
        sections.append((address, virtual_size, raw_offset, raw_size))

    def rva_offset(rva: int) -> int:
        for address, _, raw, size in sections:
            if address <= rva < address + size:
                offset = raw + rva - address
                if offset < len(data):
                    return offset
        raise ValueError("PE RVA has no file-backed section")

    def data_directory(index: int) -> tuple[int, int]:
        if index >= directory_count:
            return 0, 0
        if directory + (index + 1) * 8 > optional + optional_size:
            raise ValueError("Truncated PE directory")
        return unpack("<II", directory + index * 8)

    def string(rva: int) -> str:
        offset = rva_offset(rva)
        end = data.find(b"\0", offset, offset + 1024)
        if end == -1:
            raise ValueError("Unterminated PE import")
        return data[offset:end].decode("ascii")

    def imports(index: int, delay: bool) -> list[str]:
        address, size = data_directory(index)
        if not address or not size:
            return []
        start = rva_offset(address)
        width = 32 if delay else 20
        found = []
        for step in range(min(size // width, 4096)):
            descriptor = unpack("<8I" if delay else "<5I", start + step * width)
            if not any(descriptor):
                return sorted(set(found), key=str.casefold)
            name = descriptor[1 if delay else 3]
            if delay and not descriptor[0] & 1:
                name -= image_base
            found.append(string(name))
        raise ValueError("PE imports lack a bounded terminator")

    versions = set()
    resource_rva, resource_size = data_directory(2)
    if resource_rva and resource_size:
        start = rva_offset(resource_rva)
        resource = data[start : min(start + resource_size, len(data))]
        marker = struct.pack("<II", 0xFEEF04BD, 0x10000)
        offset = resource.find(marker)
        while offset >= 0:
            if offset + 16 <= len(resource):
                high, low = struct.unpack_from("<II", resource, offset + 8)
                versions.add(
                    ".".join(
                        str(n)
                        for n in (high >> 16, high & 65535, low >> 16, low & 65535)
                    )
                )
            offset = resource.find(marker, offset + len(marker))
    certificate_offset, certificate_size = data_directory(4)
    return {
        "machine": hex(machine),
        "bits": 64 if magic == 0x20B else 32,
        "declared_file_versions": sorted(versions),
        "imports": imports(1, False),
        "delay_imports": imports(13, True),
        "certificate_table_present": bool(certificate_offset and certificate_size),
        "authenticode_verified": False,
    }


def member_path(name: str) -> PurePosixPath:
    path = PurePosixPath(name.replace("\\", "/"))
    if (
        path.is_absolute()
        or ".." in path.parts
        or any(":" in part for part in path.parts)
    ):
        raise ValueError("Unsafe archive member path")
    return path


def inspect_archive(archive_path: Path, postgres_root: Path) -> dict:
    """Inventory bounded in-memory members; never copy their contents to disk."""
    with archive_path.open("rb") as stream:
        archive_hash = hashlib.file_digest(stream, "sha256").hexdigest()
    binaries, overlaps, data_paths, readmes = {}, [], [], {}
    with zipfile.ZipFile(archive_path) as archive:
        if sum(item.file_size for item in archive.infolist()) > MAX_TOTAL_BYTES:
            raise ValueError("Archive exceeds inspection budget")
        seen = set()
        for entry in archive.infolist():
            path = member_path(entry.filename)
            key = str(path).casefold()
            if key in seen:
                raise ValueError("Duplicate archive member")
            seen.add(key)
            if entry.file_size > MAX_MEMBER_BYTES:
                raise ValueError("Archive member exceeds inspection budget")
            if entry.is_dir():
                continue
            relative = PurePosixPath(*path.parts[1:])
            if path.suffix.casefold() in (".dll", ".exe"):
                payload = archive.read(entry)
                record = pe_metadata(payload)
                record["sha256"] = hashlib.sha256(payload).hexdigest()
                record["version_string_candidates"] = sorted(
                    {
                        match.decode("ascii")
                        for match in re.findall(
                            rb"(?:GDAL|PROJ) [0-9]+\.[0-9]+\.[0-9]+"
                            rb"|[0-9]+\.[0-9]+\.[0-9]+-CAPI-[0-9.]+",
                            payload,
                        )
                    }
                )
                binaries[str(relative)] = record
                installed = postgres_root.joinpath(*relative.parts)
                if installed.is_file():
                    content = installed.read_bytes()
                    overlaps.append(
                        {
                            "path": str(relative),
                            "same_sha256": record["sha256"]
                            == hashlib.sha256(content).hexdigest(),
                            "installed": pe_metadata(content),
                        }
                    )
            if (
                path.name == "proj.db"
                or "gdal-data" in path.parts
                or path.name == "postgis.control"
            ):
                data_paths.append(str(relative))
            if len(path.parts) == 2 and path.name.casefold() in (
                "readme.txt",
                "readme.md",
            ):
                readmes[path.name] = archive.read(entry).decode(
                    "utf-8", errors="replace"
                )
    names = {PurePosixPath(name).name.casefold() for name in binaries}
    external = sorted(
        {
            name
            for binary in binaries.values()
            for name in binary["imports"] + binary["delay_imports"]
            if name.casefold() not in names
        },
        key=str.casefold,
    )
    providers = {name.casefold(): binary for name, binary in binaries.items()}
    pending = [
        "bin/libgdal-39.dll",
        "bin/libgeos_c.dll",
        "bin/libproj_9.dll",
        "lib/postgis-3.dll",
    ]
    visited, core_external = set(), set()
    while pending:
        key = pending.pop().casefold()
        if key in visited:
            continue
        visited.add(key)
        binary = providers.get(key)
        if binary is None:
            raise ValueError(f"Missing core library {key}")
        for name in binary["imports"] + binary["delay_imports"]:
            candidate = "bin/" + name.casefold()
            if candidate in providers:
                pending.append(candidate)
            else:
                core_external.add(name)
    return {
        "archive_sha256": archive_hash,
        "binaries": binaries,
        "overlaps": overlaps,
        "external_imports": external,
        "data_paths": sorted(data_paths),
        "readmes": readmes,
        "core_external_imports": sorted(core_external, key=str.casefold),
        "limits": "Static metadata only; declarations are not provenance or runtime acceptance.",
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--postgres-root", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    report = inspect_archive(args.archive, args.postgres_root)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(
        json.dumps(
            {
                "sha256": report["archive_sha256"],
                "binary_count": len(report["binaries"]),
                "overlaps": [
                    {"path": row["path"], "same_sha256": row["same_sha256"]}
                    for row in report["overlaps"]
                ],
                "core_external_imports": report["core_external_imports"],
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
