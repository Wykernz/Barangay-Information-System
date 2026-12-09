
"""Verify private media recovery using synthetic files only."""

import hashlib
import json
import stat
import tempfile
import warnings
from pathlib import Path, PurePosixPath, PureWindowsPath
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile, ZipInfo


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
    if destination.exists():
        raise RuntimeError("Existing destination rejected.")
    if not destination.parent.is_dir():
        raise RuntimeError("Recovery parent directory is unavailable.")

    with ZipFile(archive, "r") as backup:
        entries = backup.infolist()
        files: set[PurePosixPath] = set()
        directories: set[PurePosixPath] = set()

        # Reject ambiguous or platform-specific names before creating any files.
        for entry in entries:
            name = entry.filename
            path = PurePosixPath(name)
            windows_path = PureWindowsPath(name)
            if (
                not name
                or "\\" in name
                or "\x00" in name
                or path.is_absolute()
                or windows_path.is_absolute()
                or windows_path.drive
                or any(part in ("", ".", "..") for part in name.rstrip("/").split("/"))
            ):
                raise RuntimeError("Unsafe archive path rejected.")
            if stat.S_IFMT(entry.external_attr >> 16) not in (0, stat.S_IFREG, stat.S_IFDIR):
                raise RuntimeError("Archive special file rejected.")
            if path in files or path in directories:
                raise RuntimeError("Duplicate archive path rejected.")
            (directories if entry.is_dir() else files).add(path)

        for path in files:
            if any(parent in files for parent in path.parents):
                raise RuntimeError("Archive file/directory collision rejected.")
        for path in directories:
            if any(parent in files for parent in path.parents):
                raise RuntimeError("Archive file/directory collision rejected.")
        try:
            if backup.testzip() is not None:
                raise RuntimeError("Corrupt archive rejected.")
        except BadZipFile as error:
            raise RuntimeError("Corrupt archive rejected.") from error

        with tempfile.TemporaryDirectory(prefix="bims-restore-", dir=destination.parent) as tmp:
            staged = Path(tmp) / "media"
            staged.mkdir()
            backup.extractall(staged)
            staged.rename(destination)


def main() -> int:
    with tempfile.TemporaryDirectory(
        prefix="bims-media-recovery-"
    ) as temporary:
        root = Path(temporary)

        source = root / "private-source"
        restored = root / "private-restored"

        source.mkdir()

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

        invalid_cases = {
            "duplicate": [("same.txt", "first"), ("same.txt", "second")],
            "collision": [("file", "first"), ("file/child.txt", "second")],
            "windows-path": [(r"..\escaped.txt", "Synthetic test")],
        }
        for case, members in invalid_cases.items():
            invalid = root / f"{case}.zip"
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", UserWarning)
                with ZipFile(invalid, "w") as backup:
                    for name, content in members:
                        backup.writestr(name, content)
            candidate = root / f"{case}-restored"
            try:
                restore_archive(invalid, candidate)
            except RuntimeError:
                if candidate.exists():
                    raise RuntimeError(f"{case} left a partial restore") from None
            else:
                raise RuntimeError(f"{case} archive accepted")

        symlink = root / "symlink.zip"
        link_entry = ZipInfo("linked.txt")
        link_entry.create_system = 3
        link_entry.external_attr = (stat.S_IFLNK | 0o777) << 16
        with ZipFile(symlink, "w") as backup:
            backup.writestr(link_entry, "target.txt")
        try:
            restore_archive(symlink, root / "symlink-restored")
        except RuntimeError:
            if (root / "symlink-restored").exists():
                raise RuntimeError("Symlink archive left a partial restore") from None
        else:
            raise RuntimeError("Symlink archive accepted")

        corrupt = root / "corrupt.zip"
        with ZipFile(corrupt, "w") as backup:
            backup.writestr("synthetic.txt", b"original payload")
        corrupt.write_bytes(corrupt.read_bytes().replace(b"original payload", b"tampered payload"))
        try:
            restore_archive(corrupt, root / "corrupt-restored")
        except RuntimeError:
            if (root / "corrupt-restored").exists():
                raise RuntimeError("Corrupt archive left a partial restore") from None
        else:
            raise RuntimeError("Corrupt archive accepted")

        print("PASS: duplicate, collision, special and corrupt entries rejected")
        print("PASS: restored media integrity preserved")

    print("PASS: temporary synthetic media removed")
    print("PASS: synthetic private media recovery acceptance")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
