# Native GIS environment inspection and approval gates

2026-12-07, Asia/Manila. Baseline 624f029 on feature/geographic-validation.
**Read-only binary inspection and inert planning only. No archive extraction,
downloaded DLL loading, new server startup, installation or migration execution.**

## Environment and provenance findings

The working tree was clean at the reviewed checkpoint. Installed PostgreSQL is
in C:/Program Files/PostgreSQL/18; postgres.exe is AMD64, declared PE file version
18.0.4.0 (previous executed version check recorded 18.4). No new postgres executable
was run today and no database connection was made. No postgis extension control
file was found under the installed share/extension directory.

scripts/python.cmd selects the embedded Python fallback: 3.12.10, AMD64, with
Django 5.2.19. This Python imports the repository packages through embedded_runner.
Its Python path setup does not configure DLL search directories. Native library
and discovery code was read as text; no GeoDjango native import was attempted.

Archive: C:/Users/ASUS/Downloads/postgis-bundle-pg18-3.7.0x64.zip.
Current SHA256:
`C24D2407B4A5B8A7511D8E6F400DE0BAC8C214D93323B409516EAB89BB474077`.
Current MD5: `41338F51303A83AD26E903F8AAACCD83`. Both match prior local records.
Published MD5 retrieval failed through the web tool in this session; the earlier
published-match claim was not independently revalidated today. No authenticated
publisher SHA256/signature for this exact archive was established.

The archive retains Zone.Identifier, ZoneId=3, with the OSGeo download-cache
origin. This records a download origin, not a signature or integrity attestation.
No markings were changed. Get-AuthenticodeSignature reports NotSigned for the
installed postgres.exe and the separate downloaded installer. Archive primary
DLLs have no PE certificate table; their Authenticode was not verified by Windows
because they were not extracted. Signature presence/reputation and malware safety
are not established by a matching hash or static PE inspection.

The [PostGIS publisher listing](https://postgis.net/documentation/getting_started/install_windows/released_versions/)
identifies PG18 x64 bundles. In-memory reads confirm postgis.control declares
3.7.0 and primary DLLs are AMD64. Embedded strings include GDAL 3.13.1,
GEOS 3.15.1-CAPI-1.21.2 and PROJ 9.8.1. They agree with the current publisher
listing, but are self-declared strings, not runtime version verification. A GDAL
3.6.0 string also occurs in a diagnostic message; the inspector deliberately
labels these as candidates instead of mistaking every string for a version.

139 PE members were inspected without extraction. One is an x86 managed GUI
Gettext assembly; it is not a core GIS DLL and is excluded from the runtime plan.
All five primary libraries (GDAL, GEOS, GEOS C, PROJ, PostGIS) are AMD64. GUI tools,
raster loaders, optional extensions and unrelated plugins need not be staged.

### DLL conflicts and unresolved dependency closure

All eight overlapping bin DLLs have different SHA256 values:
libcrypto-3-x64.dll, libssl-3-x64.dll, libcurl.dll, libiconv-2.dll, liblz4.dll,
libwinpthread-1.dll, libzstd.dll and zlib1.dll. Declared installed/archive versions
include OpenSSL 3.5.7.0 versus 3.0.7.0 and iconv 1.18.0.0 versus 1.17.0.0.
Equal declared versions for curl/pthread/zlib do not imply equal binaries.
Never overlay this package on the installed server or mix dependency trees blindly.

GDAL directly imports PROJ, curl, OpenSSL, SQLite, XML, archive/compression,
TIFF/OpenJPEG/WebP and MinGW C++/GCC/pthread libraries. GEOS C imports GEOS and the
MinGW runtime. PostGIS imports GEOS C, PROJ, protobuf-c, XML, C++/pthread and the
host postgres.exe. Windows/API-set dependencies remain supplied by the OS.

Core bin dependency resolution exposes two issues:

- bin/libcurl.dll imports libnghttp2-14.dll, absent from the entire archive and
  not found in installed PostgreSQL bin or System32.
- libbrotlidec.dll is absent from core bin and the installed/system paths. It
  exists only under bin/postgisgui, with other Brotli GUI DLLs. A GUI subtree is
  not automatically searched by the Windows loader. Do not add that directory
  globally or copy/rename its DLLs without a reviewed vendor dependency manifest.

Optional GUI imports also reference missing libicuuc74.dll and libgailutil-18.dll.
Their absence is separate from the core curl blocker. Static import tables do not
capture arbitrary runtime LoadLibrary/plugin calls or prove ABI compatibility.
The ignored .local/gis-audit/archive.json retains full hashes, declared imports,
overlap metadata and text READMEs; it contains no extracted executable files.

### Django compatibility and paths

The local GDAL loader probes gdal310 through gdal301; it does not automatically
find libgdal-39.dll. The GEOS loader probes geos_c/libgeos_c-1, rather than this
bundle's libgeos_c.dll. Explicit Django settings are needed, not just environment
variable names: current application settings do not map GDAL_LIBRARY_PATH or
GEOS_LIBRARY_PATH environment variables into Django settings.

[Django 5.2's published matrix](https://docs.djangoproject.com/en/5.2/ref/contrib/gis/install/geolibs/)
lists GDAL through 3.10, GEOS through 3.13 and PROJ 9.x; newer versions may work
but are not acceptance evidence. This bundle's GDAL/GEOS are beyond that matrix.
Do not rename a DLL to a probed name or upgrade Django to hide the mismatch.
The installed security check warns for GDAL older than 3.9; prefer a listed
GDAL 3.10 client library with the current Django rather than an older downgrade.

If a complete Windows bundle is subsequently approved, isolate server and client
trees under .local/gis-native/<run-id>, retain the baseline, and review every
overlap first. Candidate client paths relative to its reviewed runtime tree:

| Configuration | Candidate value, not activated |
|---|---|
| Django GDAL_LIBRARY_PATH | bin/libgdal-39.dll (only if that library is approved) |
| Django GEOS_LIBRARY_PATH | bin/libgeos_c.dll, the C API |
| GDAL_DATA | gdal-data directory |
| PROJ_DATA | share/contrib/postgis-3.7/proj, containing proj.db |
| DLL search | process-only os.add_dll_directory, retaining handles |
| PROJ network | OFF for deterministic offline synthetic checks |

No global PATH, registry, service environment or app settings change was made.
Do not discover DLLs from arbitrary GUI/other-application directories. Verify the
entire dependency manifest before loading anything and stop on application-control
denial rather than unblocking files or changing policy.

## Windows platform and recommended alternative

Read-only registry reports build 26300, DisplayVersion 26H2, and product label
Windows 10 Home Single Language; the label alone is not a reliable OS-edition or
Hyper-V availability conclusion. HypervisorPresent=True. Processor CIM reports
64-bit address width and False for virtualization firmware/VM extensions/SLAT;
those flags can be masked by an active hypervisor, so they do not establish that
BIOS virtualization is disabled. vmcompute is present but stopped. No WslService
or LxssManager service was returned. Docker/VMware/VirtualBox commands were not
found in PATH. wsl.exe exists, but was not executed or repaired; previously
recorded WSL errors remain historical. Optional feature state is unconfirmed.

Initial CIM queries were sandbox-denied; read-only broader execution queries
succeeded. No elevated feature-management or installation operations occurred.
VerifiedAndReputablePolicyState=1 indicates Smart App Control enforcement per
[Microsoft's state documentation](https://learn.microsoft.com/en-us/windows/security/application-security/application-control/windows-defender-application-control/wdac).
No attempted load established whether these particular DLLs would be permitted.

**Do not execute this ZIP as a standalone runtime.** It has an unresolved core
dependency, conflicting DLLs, unverified execution trust and a newer client stack
than Django's listed matrix. Obtain a corrected, complete vendor-verified Windows
bundle, or prefer a separate approved Debian 13 development VM/host. Nothing has
been installed, downloaded as executable content or provisioned for either route.

The Debian route is concrete: Debian's package pages list
[GDAL 3.10.3](https://packages.debian.org/trixie/libgdal36) and
[GEOS 3.13.1](https://packages.debian.org/trixie/libgeos-c1t64), within the Django
matrix. [PGDG](https://wiki.postgresql.org/wiki/Apt) supports Debian 13, PostgreSQL
18 and PostGIS packages. On the approved host, resolve and pin actual package
versions and verify repository signatures before installation; that verification
has not occurred on a target host yet. Do not
assume the Windows embedded interpreter is portable: use a separate Linux venv
with reviewed requirements and record its Python version. No Linux host/access,
VM software installation, disk location, cost or network permission is implied.

## Migration 0002 source review: blockers before operational use

This is a source review, not SQL execution. Migration files are unchanged here.

1. **High: mutable search_path and unqualified relations/functions.** Trigger and
   actor-check functions have no pinned search_path and use unqualified auth,
   audit and GIS table names. A caller with temporary/schema creation rights can
   influence resolution. Before restricted-role acceptance, schema-qualify or pin
   trusted schemas with pg_temp last, and deny untrusted schema creation/TEMP.
   Do not convert functions to SECURITY DEFINER as an unreviewed shortcut. See
   [PostgreSQL function/search-path guidance](https://www.postgresql.org/docs/18/sql-createfunction.html).
2. **Actor capability is not authenticated actor binding.** A supplied actor FK
   can name another privileged staff account. The explicit capability check and
   transaction-stamped audit do not prove who made the request. No trusted write
   service or staff-to-scope authorization layer exists yet. Keep routes absent;
   test impersonation and scope rights before operational use. A shared runtime
   credential must remain behind a trusted authenticated application boundary.
3. **Numeric precision remains an input-boundary gap.** numeric(40,20) coercion
   precedes row triggers; full_clean is not automatically invoked by save/bulk/raw
   SQL. Future services must reject precision loss before insert. Do not claim
   raw-input exactness is enforced by the current database triggers.
4. **Runtime ownership/grants are unconfigured.** Functions are invoker-rights
   and need appropriate read/lock privileges on referenced tables. Nonowner tests
   must prove which minimal permissions are needed; owner-only passing tests are
   insufficient. Row audit guards do not prevent TRUNCATE of audit_auditevent if
   that privilege is mistakenly granted. Deny it explicitly.
5. **No-truncate triggers affect native test cleanup.** Tests using normal Django
   flush (notably future concurrent TransactionTestCase tests) may fail during
   cleanup. Use rollback-based tests or separately disposable databases for those
   cases; never disable integrity guards simply to obtain a green suite.

Same-scope approved selection, exact history/deferred audit checks, SHA256 over
XDR EWKB, nonfinite bounds, immutable history and conservative stored-metric reason
checks are present in source. Their correctness remains unverified on PostGIS.
Locked selection -> boundary -> housing unit -> location ordering is visible;
two-connection deadlock/activation races are still pending. The audit root
transaction stamp must be tested across savepoints, rollback and stale events.
Guarded reverse acquires table locks before dropping guards, but actual empty
reverse and populated refusal are still unexecuted. Existing native tests check
duplicate UUID rejection, not complete service-level idempotent retry semantics.

## Staged acceptance and approvals

scripts/gis_acceptance_plan.py renders 15 ordered approval-gated stages as JSON.
It creates no directories and has no executor. That is deliberate: no approved
binary set/host exists yet. Its default target is an ignored child of .local;
an external Linux workspace must be explicitly approved before use.

Sequence: provenance/dependency manifest; GDAL import; GEOS point; PROJ synthetic
4326/3857 round trip; fresh SCRAM loopback PostgreSQL cluster; extension availability
and approved CREATE EXTENSION in new DB; PostGIS_Full_Version; GeoDjango setup;
native migration-state comparison; sqlmigrate collection/review; approved forward
migration; trigger tests; empty/populated guarded reversal; distinct restricted
nonowner-role acceptance; full GIS regression, then stop cluster and retain logs.
All inputs are synthetic, no indicative official boundary substitution.

For either approved route, use a unique run directory, random secret and unused
loopback port; verify data_directory and a run marker before every command. Never
load backend/.env or permit an arbitrary existing DB connection. Separate client
and server dependencies; preserve package hashes, source URLs and installed-file
manifest. Stop on dependency, policy, SQL or test failure. No background startup,
service registration, firewall change, public listener or automatic migrations.

Approval requests, in order:

1. Select/provide an existing disposable Debian 13 VM/host, or authorize a separately
   reviewed VM provisioning plan. No Windows repair/software installation implied.
   Alternatively obtain a corrected, verifiable complete Windows bundle; the
   current archive is not recommended for execution.
2. Approve exact repositories/packages, isolated location, extraction/installation
   and native library/server execution after package resolution/provenance review.
   Preserve Windows protections if that route is chosen.
3. After native startup and collected SQL review, explicitly approve migration
   execution only against the newly created disposable test databases and roles.

These gates come directly from the user's requirement to request approval before
extraction, native execution, installation or runtime startup, not an inferred
skill requirement. No such operation was performed in this checkpoint.

## Commands, evidence and handoff

Main repeatable commands executed from repository root:

```powershell
.\scripts\python.cmd scripts/inspect_gis_archive.py --archive 'C:\Users\ASUS\Downloads\postgis-bundle-pg18-3.7.0x64.zip' --postgres-root 'C:\Program Files\PostgreSQL\18' --output .local/gis-audit/archive.json
.\scripts\python.cmd scripts/gis_acceptance_plan.py --root .local/gis-native/review-pending
.\scripts\python.cmd -m pytest scripts/test_gis_preflight.py -q -p no:cacheprovider --basetemp=.local/gis-audit/pytest-static-01
.\scripts\python.cmd -m ruff check --isolated --select E,F,I --line-length 100 scripts/inspect_gis_archive.py scripts/gis_acceptance_plan.py scripts/test_gis_preflight.py
.\scripts\python.cmd -m ruff format --check scripts/inspect_gis_archive.py scripts/gis_acceptance_plan.py scripts/test_gis_preflight.py
Get-FileHash -LiteralPath 'C:\Users\ASUS\Downloads\postgis-bundle-pg18-3.7.0x64.zip' -Algorithm MD5
Get-AuthenticodeSignature -LiteralPath 'C:\Program Files\PostgreSQL\18\bin\postgres.exe'
Get-AuthenticodeSignature -LiteralPath 'C:\Users\ASUS\Downloads\postgis-bundle-pg18x64-setup-3.7.0-3.exe'
Get-Content 'C:\Users\ASUS\Downloads\postgis-bundle-pg18-3.7.0x64.zip' -Stream Zone.Identifier
Get-CimInstance Win32_ComputerSystem
Get-CimInstance Win32_Processor
Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -Name ProductName,DisplayVersion,CurrentBuildNumber
Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -Name VerifiedAndReputablePolicyState
Get-Service vmcompute,LxssManager,WslService -ErrorAction SilentlyContinue
Get-Command docker,wsl,vmrun,VBoxManage -ErrorAction SilentlyContinue
git diff --check
```

Additional read-only commands inspected source and archive metadata as described
above. PE parsing used scripts/python.cmd -c to read JSON and installed binary
bytes; no binary was loaded. ruff format and import sorting were run on the new
scripts. Initial lint errors were corrected. Initial pytest default-temp setup
hit sandbox permissions (13 passed/5 setup errors); the workspace-local temp run
completed **18 passed, 0 skipped, 0 failures in 161.11s**. It used inert metadata
buffers only, not replacement GIS modules or DLLs. Final lint/format/whitespace
checks pass. No native acceptance stage has passed or been attempted.

Files added: static archive inspector, inert acceptance planner, their tests and
this runbook. Decision/status/traceability documentation updated. No application
models/migrations/frontends changed. Historical application baseline remains
274 backend passed, 302 frontend passed, 49 native skipped; those suites were not
rerun because this checkpoint loads no GIS and starts no test database runtime.
Progress **76.25% (30.5/40), change 0 points**. Next executable validation is
read-only package/version resolution on an approved test host, followed by the
separate package/execution approval. No native acceptance or production credit.

## Native GIS startup checkpoint (2026-12-08)

The isolated Debian 13.5 WSL environment is now installed and
native infrastructure smoke tests have passed.

PostgreSQL 18.7, PostGIS 3.7.0, GDAL 3.13.3, GEOS 3.15.1
and PROJ 9.9.0 were exercised using synthetic inputs.

The duplicate Django GIS application label was resolved.
Both application startup modes and two automated regression
tests passed. See `GIS_NATIVE_STARTUP.md`.

This supersedes the earlier pending native infrastructure
and application startup status only.

Native migration execution, restricted-role acceptance,
full compatibility verification and the documented SQL
security blockers remain outstanding.
