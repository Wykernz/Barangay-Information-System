"""Pure unit tests for standalone --schema isolated Redis orchestration."""

import importlib.util
import sys
import types
from pathlib import Path

import pytest

SCRIPT_PATH = Path(__file__).resolve().parent / "test_backend_native.py"


def _load_runner():
    spec = importlib.util.spec_from_file_location("test_backend_native_mod", SCRIPT_PATH)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def test_configure_schema_redis_starts_disposable_server_without_leaking_url(
    tmp_path, monkeypatch, capsys
):
    runner = _load_runner()
    monkeypatch.delenv("BIMS_RATE_LIMIT_REDIS_URL", raising=False)
    monkeypatch.setattr(runner.shutil, "which", lambda name: "/usr/bin/redis-server")

    created = {}

    class FakeDisposableRedis:
        def __init__(self, directory):
            self.directory = directory
            self.url = "redis://bims_rate_limit:super-secret-value@127.0.0.1:41234/0"
            self.stopped = False
            created["server"] = self

        def stop(self):
            self.stopped = True

    fake_module = types.ModuleType("common.test_rate_limits_redis")
    fake_module.DisposableRedis = FakeDisposableRedis
    monkeypatch.setitem(sys.modules, "common.test_rate_limits_redis", fake_module)

    server = runner.configure_schema_redis(tmp_path)
    assert server is created["server"]
    assert runner.os.environ["BIMS_RATE_LIMIT_REDIS_URL"] == server.url
    assert server.directory == tmp_path / "redis"
    assert server.directory.is_dir()

    captured = capsys.readouterr()
    assert "super-secret-value" not in captured.out
    assert "super-secret-value" not in captured.err
    assert "Isolated Redis started" in captured.out


def test_configure_schema_redis_fails_closed_without_redis_server(tmp_path, monkeypatch):
    runner = _load_runner()
    monkeypatch.delenv("BIMS_RATE_LIMIT_REDIS_URL", raising=False)
    monkeypatch.delenv("BIMS_RATE_LIMIT_BACKEND", raising=False)
    monkeypatch.setattr(runner.shutil, "which", lambda name: None)

    with pytest.raises(RuntimeError, match="SEC-01 checks E901/E902/E903 remain enforced"):
        runner.configure_schema_redis(tmp_path)

    assert "BIMS_RATE_LIMIT_BACKEND" not in runner.os.environ
    assert "BIMS_RATE_LIMIT_REDIS_URL" not in runner.os.environ


def test_configure_schema_redis_reuses_external_non_operational_url(tmp_path, monkeypatch):
    runner = _load_runner()
    external_url = "redis://user:pass@127.0.0.1:45123/0"
    monkeypatch.setenv("BIMS_RATE_LIMIT_REDIS_URL", external_url)
    monkeypatch.setattr(
        runner.shutil,
        "which",
        lambda name: (_ for _ in ()).throw(AssertionError("should not probe redis-server")),
    )

    assert runner.configure_schema_redis(tmp_path) is None
    assert runner.os.environ["BIMS_RATE_LIMIT_REDIS_URL"] == external_url


@pytest.mark.parametrize(
    "bad_url",
    [
        "redis://user:pass@127.0.0.1:6379/0",
        "redis://user:pass@127.0.0.1/0",
    ],
)
def test_configure_schema_redis_rejects_operational_port_6379(tmp_path, monkeypatch, bad_url):
    runner = _load_runner()
    monkeypatch.setenv("BIMS_RATE_LIMIT_REDIS_URL", bad_url)

    with pytest.raises(RuntimeError, match="6379"):
        runner.configure_schema_redis(tmp_path)
