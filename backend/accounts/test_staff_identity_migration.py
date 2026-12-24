"""Migration acceptance owns a separate cluster, never the suite's retained records."""

import os
import subprocess
import sys
from pathlib import Path


def test_staff_identity_migration_in_fresh_cluster():
    root = Path(__file__).resolve().parents[2]
    result = subprocess.run(
        [
            sys.executable,
            str(root / "scripts" / "test_backend_native.py"),
            "--staff-identity-migrations",
        ],
        env={**os.environ, "BIMS_ISOLATED_CONCURRENCY": "1"},
        cwd=root,
        capture_output=True,
        text=True,
        timeout=180,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "PASS: staff identity migration preservation and reverse guard." in result.stdout
