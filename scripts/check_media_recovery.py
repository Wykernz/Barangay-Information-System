
"""Verify private media recovery using synthetic files only."""

import hashlib
import json
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


def checksum(path: Path) -> str:
    digest = hashlib.sha256()

    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)

    return digest.hexdigest()


def inventory(root: Path) -> dict[str, str]:
    return {
        path.relative_to(root).as_posix(): checksum(path)
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


def restore_archive(archive: Path, destination: Path) -> None:
    destination = destination.resolve()

    with ZipFile(archive, "r") as backup:
        entries = backup.infolist()
        seen: set[Path] = set()

        # Validate every destination before extracting anything.
        for entry in entries:
            target = (destination / entry.filename).resolve()

            if not target.is_relative_to(destination):
                raise RuntimeError("Unsafe archive path rejected.")

            if target in seen:
                raise RuntimeError("Duplicate archive path rejected.")

            if target.exists():
                raise RuntimeError("Existing destination rejected.")

            seen.add(target)

        backup.extractall(destination)


def main() -> int:
    with tempfile.TemporaryDirectory(
        prefix="bims-media-recovery-"
    ) as temporary:
        root = Path(temporary)

        source = root / "private-source"
        restored = root / "private-restored"

        source.mkdir()
        restored.mkdir()

        files = {
            "profiles/synthetic-profile.txt": b"Synthetic profile",
            "documents/synthetic-document.txt": b"Synthetic document",
            "attachments/synthetic-record.bin": bytes(range(256)),
        }

        for relative, content in files.items():
            target = source / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)

        expected = inventory(source)

        archive = root / "synthetic-media.zip"
        manifest = root / "manifest.json"

        with ZipFile(
            archive,
            "w",
            compression=ZIP_DEFLATED,
        ) as backup:
            for relative in expected:
                backup.write(source / relative, relative)

        manifest.write_text(
            json.dumps(
                {
                    "archive_sha256": checksum(archive),
                    "files": expected,
                },
                indent=2,
            ),
            encoding="utf-8",
        )

        recorded = json.loads(
            manifest.read_text(encoding="utf-8")
        )

        if checksum(archive) != recorded["archive_sha256"]:
            raise RuntimeError("Archive checksum mismatch.")

        print("PASS: synthetic media backup integrity")

        restore_archive(archive, restored)

        if inventory(restored) != recorded["files"]:
            raise RuntimeError("Recovered media mismatch.")

        print("PASS: recovered media matches original files")

        try:
            restore_archive(archive, restored)
        except RuntimeError:
            print("PASS: existing media overwrite rejected")
        else:
            raise RuntimeError("Existing media was overwritten.")

        unsafe = root / "unsafe.zip"

        with ZipFile(unsafe, "w") as backup:
            backup.writestr("../escaped.txt", "Synthetic test")

        try:
            restore_archive(unsafe, restored)
        except RuntimeError:
            print("PASS: unsafe archive path rejected")
        else:
            raise RuntimeError("Unsafe archive path accepted.")

        if (root / "escaped.txt").exists():
            raise RuntimeError("Archive escaped recovery directory.")

        if inventory(restored) != expected:
            raise RuntimeError("Recovery files unexpectedly changed.")

        print("PASS: restored media integrity preserved")

    print("PASS: temporary synthetic media removed")
    print("PASS: synthetic private media recovery acceptance")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
