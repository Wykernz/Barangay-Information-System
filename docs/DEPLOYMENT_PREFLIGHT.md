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
