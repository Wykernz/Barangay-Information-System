# Private HTTPS LAN deployment preflight

2026-12-03. This is a configuration gate, not a completed deployment.
The server, database and private storage remain behind a trusted local network;
do not expose Django or PostgreSQL directly to the public internet.

From the repository root, after configuring the gitignored `backend/.env` for
the intended deployment, run:

```powershell
.\scripts\python.cmd scripts/check_lan_readiness.py
.\scripts\python.cmd scripts/dev.py check --deploy
.\scripts\python.cmd scripts/dev.py makemigrations --check --dry-run
```

The first command checks that production debug is off, GIS is enabled, allowed
hosts are explicit, `BIMS_HTTPS_ORIGIN` is one matching HTTPS LAN origin, secrets
are not placeholders, and the trusted HTTPS proxy header is opted into. It
also checks a matching `BIMS_LAN_HOST`, a private `BIMS_LAN_BIND` interface,
existing absolute certificate/key paths, and existing frontend build and
collected-static directories. It does not inspect certificate trust or key
contents. The parameterized `infra/Caddyfile.example` routes the SPA, static
assets and unchanged `/api` paths through one HTTPS site. The Django upstream
must bind only to `127.0.0.1:8000` under a managed production WSGI server;
`runserver` is for development only. Caddy is not bundled in this repository.
The template deliberately disables Caddy's automatic HTTP redirect listener.
Validate it with an installed Caddy 2 binary after setting the environment:

```powershell
caddy validate --config .\infra\Caddyfile.example --adapter caddyfile
```

Do not start this template until the chosen LAN host, interface, certificate,
firewall and WSGI process have been reviewed. Build `frontend/dist` and run
`collectstatic --noinput` before validating the file paths. Verify the
certificate and staff sign-in on both iPhone and Android using synthetic data.
See the [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy),
[bind](https://caddyserver.com/docs/caddyfile/directives/bind), and
[TLS](https://caddyserver.com/docs/caddyfile/directives/tls) documentation for
the template directives.

The preflight still
prints only issue names, never configuration values. The opt-in setting trusts
`X-Forwarded-Proto` **only after** the private HTTPS ingress strips any
client-supplied copy and sets its own value. Keep the Django upstream private.

Before rollout, the operator must still select and validate the LAN host and
certificate trust on iOS/Android, ingress rules, database/private-storage
isolation, PostGIS, backup destination and restore test, staff accounts and
permissions, and recovery ownership. The preflight cannot prove these.
No production host, certificate, backup period or retention period is supplied
by this repository.

The development `.env` is expected to fail the preflight. Do not copy its
secrets or database into a production configuration.

## 2026-12-09 - Synthetic recovery acceptance

Two isolated recovery utilities are available:

- scripts/check_backup_recovery.py
- scripts/check_media_recovery.py

Verified on Windows PostgreSQL 18:

- Synthetic database backup and restoration.
- SHA-256 backup integrity verification.
- Recovered record equality and primary key enforcement.
- Corrupted backup rejection.
- Isolated PostgreSQL cluster shutdown.
- Synthetic private media backup and restoration.
- Existing media overwrite rejection.
- Unsafe archive path rejection.
- Temporary media cleanup.

Optional PostGIS recovery checks cover spatial coordinates,
SRID preservation, spatial queries and GiST index restoration.

Windows spatial acceptance could not complete because the
PostGIS extension is not installed. Native WSL verification
remains pending.

These utilities use synthetic data only. They do not constitute
production backup or recovery procedures.

Production encryption, backup destination, retention, recovery
ownership, coordinated database/media recovery and actual BIMS
recovery acceptance remain unresolved.

No production deployment, database migration or recovery
operation was performed.


## Native spatial recovery acceptance (2026-12-09)

Synthetic PostGIS backup and restoration passed in Debian
WSL using PostgreSQL 18.7 and Python 3.13.5.

Verified record equality, spatial coordinates, SRID,
spatial query execution, GiST index restoration and
corrupted archive rejection.

Linux compatibility adjustments were applied only to
the disposable acceptance workspace. Unix sockets were
disabled for the isolated loopback-only clusters.

The final native backend regression passed all 460 tests
in 20.47 seconds. The isolated cluster was stopped.

This does not authorize production deployment or migrations.
Production recovery procedures and operational approvals
remain outstanding.
