"""Startup rejection checks that never connect to any database or launch a server."""

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("native_backend.py")


class NativeStartupGuards(unittest.TestCase):
    def invoke(
        self, path: str = "", *arguments: str
    ) -> subprocess.CompletedProcess[str]:
        environment = dict(os.environ)
        for key in tuple(environment):
            if key.startswith(("DJANGO_", "POSTGRES_", "BIMS_")):
                environment.pop(key)
        environment["BIMS_NATIVE_ENV_FILE"] = path
        return subprocess.run(
            [sys.executable, str(SCRIPT), *arguments],
            env=environment,
            capture_output=True,
            text=True,
            check=False,
            timeout=15,
        )

    def test_explicit_existing_environment_required(self) -> None:
        result = self.invoke()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("existing absolute private", result.stderr)

    def test_relative_environment_rejected(self) -> None:
        result = self.invoke("backend/.env")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("existing absolute private", result.stderr)

    @unittest.skipIf(os.name == "nt", "Unix private-file permission gate")
    def test_readable_environment_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "native.env"
            path.write_text("# Synthetic test: no credentials\n")
            path.chmod(0o644)
            result = self.invoke(str(path))
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("chmod 600", result.stderr)

    def test_missing_cluster_pins_rejected_before_django(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "native.env"
            path.write_text("# Synthetic test: no credentials\n")
            path.chmod(0o600)
            result = self.invoke(str(path), "--check")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("Pin the existing native cluster", result.stderr)

    def test_unknown_option_rejected_before_configuration(self) -> None:
        result = self.invoke("", "--migrate")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Usage:", result.stderr)


if __name__ == "__main__":
    unittest.main()
