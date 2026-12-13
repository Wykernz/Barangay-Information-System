"""SEC-01B real Redis acceptance. Only disposable random-port instances are used."""

import hashlib
import math
import multiprocessing
import secrets
import shutil
import socket
import subprocess
import time

import pytest
from django.core.cache import cache
from django.test import Client

from common.rate_limits import Budget, consume, private_key, redis_client

COMMANDS = "+eval +get +set +pttl +pexpire +incr +client|setinfo"


class DisposableRedis:
    def __init__(self, directory):
        from redis import Redis

        self.directory = directory
        self.password = secrets.token_hex(32)
        self.admin_password = secrets.token_hex(32)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            self.port = sock.getsockname()[1]
        assert self.port != 6379
        self.url = f"redis://bims_rate_limit:{self.password}@127.0.0.1:{self.port}/0"
        self.admin = Redis(
            host="127.0.0.1",
            port=self.port,
            username="operator",
            password=self.admin_password,
            socket_timeout=1,
        )
        self.config = directory / "redis.conf"
        acl = directory / "users.acl"
        acl.write_text(
            "user default off\n"
            + f"user bims_rate_limit on #{hashlib.sha256(self.password.encode()).hexdigest()} "
            f"~bims:{{sec01}}:v1:* -@all {COMMANDS}\n"
            + f"user operator on #{hashlib.sha256(self.admin_password.encode()).hexdigest()} "
            "~* &* +@all\n"
        )
        acl.chmod(0o600)
        self.config.write_text(
            f"bind 127.0.0.1\nport {self.port}\nprotected-mode yes\n"
            f"aclfile {acl}\ndir {directory}\nmaxmemory 128mb\n"
            "maxmemory-policy noeviction\nappendonly yes\nappendfsync everysec\n"
            'save ""\ndaemonize no\n'
        )
        self.process = None
        self.start()

    def start(self):
        self.process = subprocess.Popen(
            ["redis-server", str(self.config)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
        )
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            try:
                if self.admin.ping():
                    return
            except Exception:
                pass
            time.sleep(0.02)
        raise RuntimeError("Disposable Redis did not start")

    def stop(self):
        if self.process is not None:
            self.process.terminate()
            self.process.wait(timeout=10)
            self.process = None


@pytest.fixture
def real_redis(tmp_path, settings, isolated_rate_limits):
    if not shutil.which("redis-server"):
        pytest.skip("Native Redis executable required for SEC-01B acceptance")
    server = DisposableRedis(tmp_path)
    settings.SECRET_KEY = secrets.token_hex(32)
    settings.RATE_LIMITS = {**settings.RATE_LIMITS, "BACKEND": "redis", "REDIS_URL": server.url}
    try:
        yield server
    finally:
        server.stop()
        redis_client.cache_clear()


def test_real_lua_expiry_saturation_and_retry_after(real_redis, settings):
    settings.RATE_LIMITS = {**settings.RATE_LIMITS, "WINDOW_SECONDS": 2}
    budget = [Budget("login_account", "synthetic-expiry")]
    key = private_key(budget[0])
    for _ in range(5):
        assert consume(budget) == 0
    ttl = real_redis.admin.pttl(key)
    time.sleep(0.25)
    for _ in range(10):
        before = real_redis.admin.pttl(key)
        wait = consume(budget)
        after = real_redis.admin.pttl(key)
        assert math.ceil(after / 1000) <= wait <= math.ceil(before / 1000)
        assert real_redis.admin.get(key) == b"5"
        assert after <= ttl - 200
    time.sleep(real_redis.admin.pttl(key) / 1000 + 0.03)
    assert real_redis.admin.get(key) is None
    assert consume(budget) == 0
    assert real_redis.admin.pttl(key) > 0


def _worker(start, queue):
    # fork inherits only the synthetic test settings. Each child opens its own pool.
    redis_client.cache_clear()
    start.wait(timeout=10)
    queue.put([consume([Budget("login_account", "synthetic-processes")]) for _ in range(10)])


@pytest.mark.skipif(not hasattr(__import__("os"), "fork"), reason="Native Linux required")
def test_real_independent_process_atomic_admission(real_redis):
    context = multiprocessing.get_context("fork")
    start, queue = context.Event(), context.Queue()
    processes = [context.Process(target=_worker, args=(start, queue)) for _ in range(4)]
    for process in processes:
        process.start()
    start.set()
    waits = []
    for _ in processes:
        waits.extend(queue.get(timeout=20))
    for process in processes:
        process.join(timeout=10)
        assert process.exitcode == 0
    assert waits.count(0) == 5
    assert len(waits) == 40
    assert all(1 <= wait <= 60 for wait in waits if wait)


def test_real_independent_account_ip_and_user_budgets(real_redis, settings):
    settings.RATE_LIMITS["LIMITS"] = {
        **settings.RATE_LIMITS["LIMITS"],
        "login_account": 1,
        "login_ip": 3,
        "authenticated": 1,
    }
    for index in range(3):
        wait = consume([Budget("login_account", "a"), Budget("login_ip", "office")])
        assert (wait == 0) == (index == 0)
    assert consume([Budget("login_account", "b"), Budget("login_ip", "office")]) > 0
    assert consume([Budget("login_account", "c"), Budget("login_ip", "other")]) == 0
    for user in ("one", "two"):
        assert consume([Budget("authenticated", user)]) == 0
        assert consume([Budget("authenticated", user)]) > 0


def test_real_http_retry_after_and_missing_ttl_repair(real_redis, settings):
    settings.RATE_LIMITS = {
        **settings.RATE_LIMITS,
        "WINDOW_SECONDS": 2,
        "LIMITS": {**settings.RATE_LIMITS["LIMITS"], "anonymous": 1},
    }
    client = Client()
    assert client.get("/api/v1/auth/csrf/").status_code == 200
    key = private_key(Budget("anonymous", "127.0.0.1"))
    real_redis.admin.persist(key)
    response = client.get("/api/v1/auth/csrf/")
    assert response.status_code == 429
    assert int(response["Retry-After"]) == 2
    assert 0 < real_redis.admin.pttl(key) <= 2000
    assert real_redis.admin.get(key) == b"1"


def test_real_acl_and_protected_mode(real_redis):
    from redis import Redis
    from redis.exceptions import AuthenticationError, ResponseError

    app = redis_client(real_redis.url)
    with pytest.raises(AuthenticationError):
        Redis(port=real_redis.port).get("bims:{sec01}:v1:any")
    for command in [
        ("CONFIG", "GET", "*"),
        ("FLUSHDB",),
        ("FLUSHALL",),
        ("ACL", "LIST"),
        ("SELECT", 1),
        ("DEL", "bims:{sec01}:v1:any"),
        ("GET", "outside:namespace"),
        ("SET", "outside:namespace", "1"),
        ("EVAL", "return redis.call('GET', KEYS[1])", 1, "outside:namespace"),
        ("EVAL", "return redis.call('DEL', KEYS[1])", 1, "bims:{sec01}:v1:any"),
    ]:
        with pytest.raises(ResponseError):
            app.execute_command(*command)
    assert real_redis.admin.config_get("protected-mode")["protected-mode"] == "yes"
    assert consume([Budget("write", "synthetic-allowed")]) == 0


def test_real_outage_503_no_fallback_and_recovery(real_redis):
    client = Client()
    assert client.get("/api/v1/auth/csrf/").status_code == 200
    real_redis.stop()
    for _ in range(2):
        response = client.get("/api/v1/auth/csrf/")
        assert response.status_code == 503
        assert "Retry-After" not in response
        assert response["Cache-Control"] == "private, no-store"
    assert cache.get("sec01-local-counters") is None
    real_redis.start()
    assert client.get("/api/v1/auth/csrf/").status_code == 200


def test_real_restart_preserves_unexpired_and_expires_elapsed(real_redis):
    budget = [Budget("login_account", "synthetic-restart")]
    for _ in range(5):
        assert consume(budget) == 0
    key = private_key(budget[0])
    before = real_redis.admin.pttl(key)
    real_redis.stop()
    real_redis.start()
    assert consume(budget) > 0
    assert 0 < real_redis.admin.pttl(key) <= before
    real_redis.admin.pexpire(key, 100)
    real_redis.stop()
    time.sleep(0.15)
    real_redis.start()
    assert consume(budget) == 0


def test_real_noeviction_oom_fails_closed(real_redis):
    key = private_key(Budget("write", "synthetic-retained"))
    assert consume([Budget("write", "synthetic-retained")]) == 0
    real_redis.admin.config_set("maxmemory", 1)
    assert real_redis.admin.config_get("maxmemory-policy")["maxmemory-policy"] == "noeviction"
    response = Client().get("/api/v1/auth/csrf/")
    assert response.status_code == 503
    assert real_redis.admin.get(key) == b"1"
    assert real_redis.admin.info("stats")["evicted_keys"] == 0
    real_redis.admin.config_set("maxmemory", 128 * 1024 * 1024)
    assert Client().get("/api/v1/auth/csrf/").status_code == 200


@pytest.mark.django_db
def test_real_login_csrf_authorized_reads_and_health_isolation(real_redis, django_user_model):
    user = django_user_model.objects.create_superuser(
        username="synthetic-redis-staff", password="Synthetic-sec01b-test-password"
    )
    client = Client(enforce_csrf_checks=True)
    assert client.get("/api/v1/auth/csrf/", secure=True).status_code == 200
    assert (
        client.post(
            "/api/v1/auth/login/", {}, content_type="application/json", secure=True
        ).status_code
        == 403
    )
    response = client.post(
        "/api/v1/auth/login/",
        {"username": user.username, "password": "Synthetic-sec01b-test-password"},
        content_type="application/json",
        HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value,
        HTTP_REFERER="https://testserver/",
        secure=True,
    )
    assert response.status_code == 200
    for path in (
        "session/",
        "overview/",
        "residents/",
        "housing-units/",
        "housing-locations/",
        "gis/config/",
    ):
        assert client.get("/api/v1/" + path, secure=True).status_code == 200
    # Generic superuser status must not grant sensitive health access.
    assert client.get("/api/v1/health/workspace/", secure=True).status_code == 403
    ordinary = django_user_model.objects.create_user(username="synthetic-no-permissions")
    client.force_login(ordinary)
    assert client.get("/api/v1/residents/", secure=True).status_code == 403
    from django.contrib.auth.models import Group

    ordinary.groups.add(Group.objects.get_or_create(name="Health Workers")[0])
    assert client.get("/api/v1/health/workspace/", secure=True).status_code == 200
    assert client.get("/api/v1/residents/", secure=True).status_code == 403


@pytest.mark.django_db
def test_real_gis_replay_revision_and_outage_preserve_history(
    real_redis, django_user_model, settings
):
    from uuid import uuid4

    from gis.models import HousingLocation
    from households.models import HousingUnit

    user = django_user_model.objects.create_superuser(username="synthetic-redis-gis")
    client = Client()
    client.force_login(user)
    settings.RATE_LIMITS["LIMITS"] = {**settings.RATE_LIMITS["LIMITS"], "gis": 1}
    unit = HousingUnit.objects.create(label="Synthetic isolated Redis property", created_by=user)
    operation = str(uuid4())
    command = {
        "housing_unit": str(unit.pk),
        "operation_id": operation,
        "expected_location": None,
        "coordinates": [2.5, 1.25],
        "source": "Synthetic",
        "collection_method": "Manual test",
        "source_crs": "EPSG:4326",
        "accuracy_m": None,
    }
    assert (
        client.post(
            "/api/v1/housing-locations/", command, content_type="application/json"
        ).status_code
        == 201
    )
    assert (
        client.post(
            "/api/v1/housing-locations/", command, content_type="application/json"
        ).status_code
        == 429
    )
    # Shorten only this disposable test key to observe actual expiration.
    real_redis.admin.pexpire(private_key(Budget("gis", str(user.pk))), 1)
    time.sleep(0.02)
    replay = client.post("/api/v1/housing-locations/", command, content_type="application/json")
    assert replay.status_code == 201
    assert replay.json()["id"] == operation
    assert HousingLocation.objects.count() == 1
    real_redis.admin.pexpire(private_key(Budget("gis", str(user.pk))), 1)
    time.sleep(0.02)
    correction = {**command, "operation_id": str(uuid4()), "expected_location": operation}
    assert (
        client.post(
            "/api/v1/housing-locations/", correction, content_type="application/json"
        ).status_code
        == 201
    )
    assert (
        str(HousingLocation.objects.get(pk=operation).superseded_by_id)
        == correction["operation_id"]
    )
    real_redis.admin.pexpire(private_key(Budget("gis", str(user.pk))), 1)
    time.sleep(0.02)
    assert (
        client.post(
            "/api/v1/housing-locations/",
            {**command, "operation_id": str(uuid4())},
            content_type="application/json",
        ).status_code
        == 409
    )
    real_redis.stop()
    assert (
        client.post(
            "/api/v1/housing-locations/", correction, content_type="application/json"
        ).status_code
        == 503
    )
    assert HousingLocation.objects.count() == 2
