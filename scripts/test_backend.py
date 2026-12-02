"""Run pytest with the gitignored local Django configuration loaded."""

import os
import runpy
import sys
from pathlib import Path

from dev import load_environment

if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    load_environment(root / "backend" / ".env")
    os.chdir(root / "backend")
    sys.path.insert(0, str(root / "backend"))
    sys.argv = ["pytest", *sys.argv[1:]]
    runpy.run_module("pytest", run_name="__main__")
