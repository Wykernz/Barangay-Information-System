"""Static verification for Caddy manifest MIME, worker headers, and proxy trust."""

from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
CADDYFILES = (
    ROOT / "infra" / "Caddyfile.example",
    ROOT / "infra" / "Caddyfile.demo.example",
    ROOT / "infra" / "railway" / "Caddyfile",
)


@pytest.mark.parametrize("path", CADDYFILES, ids=lambda p: p.relative_to(ROOT).as_posix())
def test_caddyfile_enforces_pwa_mime_cache_and_proxy_headers(path: Path):
    text = path.read_text(encoding="utf-8")
    assert "header X-Content-Type-Options nosniff" in text
    assert "/manifest.webmanifest" in text
    assert "Content-Type application/manifest+json" in text
    assert "/sw.js" in text
    assert "Content-Type application/javascript" in text
    assert 'header Cache-Control "no-cache"' in text
    assert "header_up X-Forwarded-Proto https" in text
    assert "header_up -Forwarded" in text
    assert "header_up -X-Real-IP" in text
    assert "header_up -X-Forwarded-Host" in text
