import json
import shutil
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

root = Path(__file__).resolve().parents[1]


class Upstream(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(403)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(dict(self.headers)).encode())

    def log_message(self, *args):
        pass


upstream = HTTPServer(("127.0.0.1", 0), Upstream)
threading.Thread(target=upstream.serve_forever, daemon=True).start()
with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
config = (
    (root / "infra/railway/Caddyfile")
    .read_text()
    .replace(":{$PORT}", f"http://127.0.0.1:{port}")
)
config = config.replace("/srv/frontend", (root / "frontend/dist").as_posix())
config = config.replace("127.0.0.1:8000", f"127.0.0.1:{upstream.server_port}")
path = root / ".local/dep05-smoke.Caddyfile"
path.write_text(config)
log = (root / ".local/dep05-smoke.log").open("w")
process = subprocess.Popen(
    [shutil.which("caddy"), "run", "--config", str(path), "--adapter", "caddyfile"],
    stdout=log,
    stderr=log,
)
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def get(path, headers=None):
    try:
        response = opener.open(
            urllib.request.Request(
                f"http://127.0.0.1:{port}{path}", headers=headers or {}
            ),
            timeout=3,
        )
    except urllib.error.HTTPError as response_error:
        response = response_error
    return response.status, response.headers, response.read()


try:
    for _ in range(60):
        try:
            if get("/")[0] == 200:
                break
        except OSError:
            pass
        time.sleep(0.1)
    else:
        raise RuntimeError("Caddy did not start")
    assert get("/residents/example")[2] == get("/")[2]
    assert get("/assets/absent.js")[0] == 404
    assert get("/media/photo.jpg")[0] == 404
    assert get("/private-media/photo.jpg")[0] == 404
    assert get("/__deployment_worker_health__")[0] == 404
    assert get("/__deployment_worker_health__/extra")[0] == 404
    assert "javascript" in get("/sw.js")[1]["Content-Type"]
    assert "manifest+json" in get("/manifest.webmanifest")[1]["Content-Type"]
    status, headers, body = get(
        "/api/v1/missing/",
        {
            "X-Forwarded-For": "203.0.113.9",
            "X-Forwarded-Proto": "http",
            "Forwarded": "for=attacker",
        },
    )
    assert status == 403 and "application/json" in headers["Content-Type"]
    forwarded = {k.lower(): v for k, v in json.loads(body).items()}
    assert forwarded["x-forwarded-for"] == "127.0.0.1"
    assert forwarded["x-forwarded-proto"] == "https"
    assert "forwarded" not in forwarded
    print(
        "PASS: Caddy SPA, missing assets, private paths, SW/manifest MIME, API JSON and header sanitization (including private Django probe denial)"
    )
finally:
    process.terminate()
    process.wait(timeout=10)
    upstream.shutdown()
    upstream.server_close()
    log.close()
