"""Isolated OS-lock acceptance; fake service adapters never contact live services.

Run on Windows for workflow tests and Debian for native tests. Standard library
only. PowerShell receives commands, without changing any execution policy.
"""

import base64
import importlib.util
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parent


def wait_for(path: Path, child: subprocess.Popen[str]) -> None:
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if path.exists():
            return
        if child.poll() is not None:
            out, err = child.communicate()
            raise AssertionError(f"Child exited before marker: {out}\n{err}")
        time.sleep(0.025)
    raise AssertionError(f"Timed out waiting for isolated marker {path}")


class ProcessTests(unittest.TestCase):
    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory(prefix="bims-lifecycle-test-")
        self.root = Path(self.directory.name)
        self.children: list[subprocess.Popen[str]] = []

    def tearDown(self) -> None:
        # Only processes created by this test harness can be terminated here.
        for child in self.children:
            if child.poll() is None:
                child.terminate()
            child.communicate(timeout=15)
        self.directory.cleanup()

    def spawn(self, command: list[str]) -> subprocess.Popen[str]:
        child = subprocess.Popen(
            command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True
        )
        self.children.append(child)
        return child

    def result(self, child: subprocess.Popen[str], code: int = 0) -> str:
        out, err = child.communicate(timeout=20)
        self.assertEqual(child.returncode, code, out + err)
        return out + err


@unittest.skipUnless(os.name == "nt", "Windows workflow lock acceptance")
class WindowsWorkflowTests(ProcessTests):
    def setUp(self) -> None:
        super().setUp()
        self.profile = self.root / "profile"
        config = self.profile / "bims-https/Caddyfile"
        config.parent.mkdir(parents=True)
        config.write_text(
            "https://192.0.2.10:8444 {\nbind 192.0.2.10\n"
            "reverse_proxy 127.0.0.1:8001\n"
            "root * C:/Barangay-Information-System/frontend/dist\n}"
        )
        (self.root / "frontend/dist").mkdir(parents=True)
        (self.root / "frontend/dist/sw.js").write_text("// synthetic shell")
        self.lock = self.root / ".local/base04/workflow.lock"
        self.lock.parent.mkdir(parents=True)

    @staticmethod
    def quote(value: str | Path) -> str:
        return "'" + str(value).replace("'", "''") + "'"

    def powershell(self, code: str) -> subprocess.Popen[str]:
        encoded = base64.b64encode(code.encode("utf-16le")).decode("ascii")
        return self.spawn(
            [
                "powershell.exe",
                "-NoProfile",
                "-NonInteractive",
                "-EncodedCommand",
                encoded,
            ]
        )

    def invoke(
        self,
        action: str = "status",
        *,
        tag: str = "job",
        delay: int = 0,
        fail: bool = False,
        unknown: bool = False,
        timeout: int = 5,
    ) -> subprocess.Popen[str]:
        # Substitute only the test checkout root. No production test-mode switch.
        source = (SCRIPTS / "bims-dev.ps1").read_text(encoding="utf-8-sig")
        source = source.replace(
            "$projectRoot = Split-Path -Parent $PSScriptRoot",
            "$projectRoot = " + self.quote(self.root),
        )
        source_path = self.root / f"{tag}-workflow-source.ps1"
        source_path.write_text(source, encoding="utf-8")
        setup = rf"""
$ErrorActionPreference = 'Stop'
$env:USERPROFILE = {self.quote(self.profile)}
$fixtureRoot = {self.quote(self.root)}
$fixtureTag = {self.quote(tag)}
$fixtureDelay = {delay}
$fixtureFail = ${str(fail).lower()}
$fixtureUnknown = ${str(unknown).lower()}
function Write-Host {{
    param([string]$Object)
    if ($Object -like 'Another BIMS lifecycle operation*') {{
        [IO.File]::WriteAllText((Join-Path $fixtureRoot "$fixtureTag.waiting"), 'waiting')
    }}
    [Console]::WriteLine($Object)
}}
function wsl.exe {{
    $index = [Array]::IndexOf($args, 'scripts/native_dev_service.py')
    if ($index -ge 0) {{
        $mode = $args[$index + 1]
        [IO.File]::WriteAllText((Join-Path $fixtureRoot "$fixtureTag.entered"), $mode)
        Add-Content (Join-Path $fixtureRoot 'events.txt') "$fixtureTag.begin.$mode"
        if ($fixtureDelay -lt 0) {{
            $deadline = [DateTime]::UtcNow.AddSeconds(15)
            while (-not (Test-Path (Join-Path $fixtureRoot "$fixtureTag.release"))) {{
                if ([DateTime]::UtcNow -gt $deadline) {{ throw 'Test barrier timed out' }}
                Start-Sleep -Milliseconds 25
            }}
        }} elseif ($fixtureDelay -gt 0) {{ Start-Sleep -Milliseconds $fixtureDelay }}
        if ($fixtureFail) {{ throw 'Synthetic operation failure' }}
        Add-Content (Join-Path $fixtureRoot 'events.txt') "$fixtureTag.end.$mode"
        if ($mode -eq 'status') {{ Write-Output 'Django: 424242' }}
    }} elseif ($args -contains 'is-active') {{ Write-Output 'active' }}
    $global:LASTEXITCODE = 0
}}
function netstat.exe {{
    ' TCP 127.0.0.1:5174 0.0.0.0:0 LISTENING 11111'
    ' TCP 192.0.2.10:8444 0.0.0.0:0 LISTENING 22222'
}}
function Get-CimInstance {{
    param($ClassName, $Filter)
    if ($Filter -match '=11111$') {{
        [pscustomobject]@{{ ProcessId=11111; Name='node.exe'; CommandLine=$(if ($fixtureUnknown) {{ 'unrelated.exe' }} else {{ Join-Path $fixtureRoot 'frontend\node_modules\vite\bin\vite.js' }}) }}
    }} else {{
        [pscustomobject]@{{ ProcessId=22222; Name='caddy.exe'; CommandLine=$(if ($fixtureUnknown) {{ 'unrelated.exe' }} else {{ Join-Path $env:USERPROFILE 'bims-https\Caddyfile' }}) }}
    }}
}}
function Get-NetIPAddress {{ [pscustomobject]@{{ AddressState='Preferred'; IPAddress='192.0.2.10' }} }}
function curl.exe {{ $global:LASTEXITCODE = 0 }}
function Start-Process {{ throw 'UNEXPECTED SERVICE START' }}
function Stop-Process {{ throw 'UNEXPECTED SERVICE TERMINATION' }}
$source = [IO.File]::ReadAllText({self.quote(source_path)})
& ([ScriptBlock]::Create($source)) -Action {action} -LockTimeoutSeconds {timeout}
"""
        return self.powershell(setup)

    def hold(self) -> subprocess.Popen[str]:
        return self.powershell(f"""
$lock = [IO.File]::Open({self.quote(self.lock)}, 'OpenOrCreate', 'ReadWrite', 'None')
try {{
    [IO.File]::WriteAllText({self.quote(self.root / "owner.ready")}, 'ready')
    while (-not (Test-Path {self.quote(self.root / "owner.release")})) {{ Start-Sleep -Milliseconds 25 }}
}} finally {{ $lock.Dispose() }}
""")

    def test_normal_status(self) -> None:
        output = self.result(self.invoke())
        self.assertIn("Django: 424242", output)
        self.assertIn("vite: 11111", output)
        self.assertIn("caddy: 22222", output)

    def test_repeated_start_reuses_processes(self) -> None:
        for tag in ("first", "second"):
            self.assertIn(
                "BIMS development ready", self.result(self.invoke("start", tag=tag))
            )
        self.assertNotIn("UNEXPECTED", (self.root / "events.txt").read_text())

    def test_start_and_status_are_serialized(self) -> None:
        start = self.invoke("start", tag="start", delay=-1)
        wait_for(self.root / "start.entered", start)
        status = self.invoke(tag="status")
        wait_for(self.root / "status.waiting", status)
        (self.root / "start.release").touch()
        self.result(start)
        self.assertIn("Another BIMS lifecycle operation", self.result(status))
        events = (self.root / "events.txt").read_text().splitlines()
        self.assertLess(
            events.index("start.end.start"), events.index("status.begin.status")
        )

    def test_concurrent_lifecycle_operations_are_serialized(self) -> None:
        first = self.invoke("restart-backend", tag="first", delay=-1)
        wait_for(self.root / "first.entered", first)
        second = self.invoke("start", tag="second")
        wait_for(self.root / "second.waiting", second)
        (self.root / "first.release").touch()
        self.result(first)
        self.assertIn("Another BIMS lifecycle operation", self.result(second))
        events = (self.root / "events.txt").read_text().splitlines()
        self.assertLess(
            events.index("first.end.restart"), events.index("second.begin.start")
        )

    def test_busy_timeout_preserves_active_lock(self) -> None:
        owner = self.hold()
        wait_for(self.root / "owner.ready", owner)
        started = time.monotonic()
        output = self.result(self.invoke(timeout=1), code=2)
        self.assertIn("lock wait timed out after 1 seconds", output)
        self.assertNotIn("IOException", output)
        self.assertFalse((self.root / "job.entered").exists())
        self.assertTrue(self.lock.exists())
        self.assertIsNone(owner.poll())
        self.assertLess(time.monotonic() - started, 12)
        (self.root / "owner.release").touch()
        self.result(owner)
        self.result(self.invoke())

    def test_lock_released_after_operation_exception(self) -> None:
        self.assertIn(
            "Synthetic operation failure", self.result(self.invoke(fail=True), code=1)
        )
        self.result(self.invoke(tag="recovery"))

    def test_lock_released_when_owner_exits(self) -> None:
        owner = self.hold()
        wait_for(self.root / "owner.ready", owner)
        contender = self.invoke()
        wait_for(self.root / "job.waiting", contender)
        owner.terminate()  # Only this test's isolated lock-holder, never a service.
        owner.communicate(timeout=15)
        self.result(contender)
        self.assertTrue(self.lock.exists())

    def test_unknown_listener_is_not_terminated(self) -> None:
        output = self.result(self.invoke("stop", unknown=True), code=1)
        self.assertIn("Unrecognized caddy listener", output)
        self.assertNotIn("UNEXPECTED SERVICE TERMINATION", output)
        self.result(self.invoke(tag="recovery"))

    def test_non_contention_open_error_is_not_retried(self) -> None:
        self.lock.mkdir()  # A directory, not an actively held lock file.
        output = self.result(self.invoke(), code=1)
        self.assertIn("BIMS status failed", output)
        self.assertNotIn("Another BIMS lifecycle operation", output)
        self.assertFalse((self.root / "job.entered").exists())
        self.lock.rmdir()
        self.result(self.invoke())


NATIVE_JOB = r"""
import builtins, importlib.util, sys, time
from pathlib import Path
script, directory, action, tag, delay, timeout, fail = sys.argv[1:]
spec = importlib.util.spec_from_file_location("native_dev_service", script)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
module.HOME = Path(directory)
events = module.HOME / "events.txt"
def record(text):
    with events.open("a") as stream:
        stream.write(tag + "." + text + "\n")
def listener():
    record("listener." + action)
    return 424242
def precheck(*args, **kwargs):
    (module.HOME / (tag + ".entered")).touch()
    record("begin." + action)
    if float(delay) < 0:
        deadline = time.monotonic() + 15
        while not (module.HOME / (tag + ".release")).exists():
            if time.monotonic() > deadline:
                raise RuntimeError("Test barrier timed out")
            time.sleep(0.025)
    else:
        time.sleep(float(delay))
    if fail == "yes":
        raise RuntimeError("Synthetic operation failure")
    record("end." + action)
def forbidden(*args, **kwargs):
    raise AssertionError("UNEXPECTED SERVICE MUTATION")
def report(*args, **kwargs):
    if args and str(args[0]).startswith("Another Django lifecycle operation"):
        (module.HOME / (tag + ".waiting")).touch()
    builtins.print(*args, **kwargs)
module.print = report
module.listener = listener
module.subprocess.run = precheck
module.subprocess.Popen = forbidden
module.os.kill = forbidden
sys.argv = [script, action, "--lock-timeout-seconds", timeout]
try:
    module.main()
except module.LifecycleBusy as error:
    print(str(error), file=sys.stderr)
    sys.exit(2)
"""


@unittest.skipIf(os.name == "nt", "Debian native flock acceptance")
class NativeLifecycleTests(ProcessTests):
    def invoke(
        self,
        action: str = "status",
        *,
        tag: str = "job",
        delay: float = 0,
        timeout: int = 5,
        fail: bool = False,
    ) -> subprocess.Popen[str]:
        return self.spawn(
            [
                sys.executable,
                "-c",
                NATIVE_JOB,
                str(SCRIPTS / "native_dev_service.py"),
                str(self.root),
                action,
                tag,
                str(delay),
                str(timeout),
                "yes" if fail else "no",
            ]
        )

    def hold(self) -> subprocess.Popen[str]:
        code = """
import fcntl, sys, time
from pathlib import Path
root = Path(sys.argv[1])
with (root / 'base04-django.lock').open('a') as stream:
    fcntl.flock(stream, fcntl.LOCK_EX)
    (root / 'owner.ready').touch()
    while not (root / 'owner.release').exists():
        time.sleep(0.025)
"""
        return self.spawn([sys.executable, "-c", code, str(self.root)])

    def test_normal_status(self) -> None:
        self.assertIn("Django: 424242", self.result(self.invoke()))

    def test_repeated_start_reuses_process(self) -> None:
        for tag in ("first", "second"):
            self.assertIn(
                "Django already running: 424242",
                self.result(self.invoke("start", tag=tag)),
            )

    def test_start_and_status_are_serialized(self) -> None:
        first = self.invoke("start", tag="start", delay=-1)
        wait_for(self.root / "start.entered", first)
        second = self.invoke(tag="status")
        wait_for(self.root / "status.waiting", second)
        (self.root / "start.release").touch()
        self.result(first)
        self.assertIn("Another Django lifecycle operation", self.result(second))
        events = (self.root / "events.txt").read_text().splitlines()
        self.assertLess(
            events.index("start.end.start"), events.index("status.listener.status")
        )

    def test_concurrent_starts_are_serialized(self) -> None:
        first = self.invoke("start", tag="first", delay=-1)
        wait_for(self.root / "first.entered", first)
        second = self.invoke("start", tag="second")
        wait_for(self.root / "second.waiting", second)
        (self.root / "first.release").touch()
        self.result(first)
        self.assertIn("Another Django lifecycle operation", self.result(second))
        events = (self.root / "events.txt").read_text().splitlines()
        self.assertLess(
            events.index("first.end.start"), events.index("second.listener.start")
        )

    def test_timeout_does_not_run_operation_or_delete_lock(self) -> None:
        owner = self.hold()
        wait_for(self.root / "owner.ready", owner)
        started = time.monotonic()
        output = self.result(self.invoke(timeout=1), code=2)
        self.assertIn("lock wait timed out after 1 seconds", output)
        self.assertNotIn("Traceback", output)
        self.assertFalse((self.root / "events.txt").exists())
        self.assertIsNone(owner.poll())
        self.assertTrue((self.root / "base04-django.lock").exists())
        self.assertLess(time.monotonic() - started, 5)
        (self.root / "owner.release").touch()
        self.result(owner)
        self.result(self.invoke())

    def test_exception_releases_lock(self) -> None:
        self.assertIn(
            "Synthetic operation failure",
            self.result(self.invoke("start", fail=True), code=1),
        )
        self.result(self.invoke(tag="recovery"))

    def test_owner_exit_releases_lock(self) -> None:
        owner = self.hold()
        wait_for(self.root / "owner.ready", owner)
        contender = self.invoke()
        wait_for(self.root / "job.waiting", contender)
        owner.terminate()
        owner.communicate(timeout=15)
        self.result(contender)
        self.assertTrue((self.root / "base04-django.lock").exists())

    def test_unknown_listener_is_rejected_before_signal(self) -> None:
        spec = importlib.util.spec_from_file_location(
            "native_dev_service", SCRIPTS / "native_dev_service.py"
        )
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        unrelated = self.spawn([sys.executable, "-c", "import time; time.sleep(30)"])
        with (
            patch.object(
                module.subprocess,
                "check_output",
                return_value=f'LISTEN users:(("python",pid={unrelated.pid},fd=3))',
            ),
            patch.object(module.os, "kill") as kill,
        ):
            with self.assertRaisesRegex(SystemExit, "unrecognized process"):
                module.listener(retries=0)
            kill.assert_not_called()
            self.assertIsNone(unrelated.poll())

    def test_cli_busy_exit_has_no_traceback(self) -> None:
        import fcntl

        home = self.root / "bis-gis"
        home.mkdir()
        with (home / "base04-django.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            result = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPTS / "native_dev_service.py"),
                    "status",
                    "--lock-timeout-seconds",
                    "0",
                ],
                env={**os.environ, "HOME": str(self.root)},
                check=False,
                capture_output=True,
                text=True,
                timeout=10,
            )
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn("Django lifecycle is busy", result.stderr)
        self.assertNotIn("Traceback", result.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
