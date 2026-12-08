# Geographic validation audit and proposal

Date: 2026-12-07 (Asia/Manila). Status: proposal; no schema or host changes.

## Repository findings

Branch `feature/geographic-validation`, clean initial worktree, and checkpoint
`af2b509670713eacb51a7074b3c661881833e5e1` match the handover.
Local `Main` exists. Remotes `fork` and `origin` match the supplied personal and
shared URLs. Remote branch tips have not been fetched or independently verified.

The traceability document describes uncertainty validation and boundary version
revalidation as outstanding, but does not define numbered P7.3/P7.4 acceptance
contracts. Their explicit checkpoint labels are in IMPLEMENTATION_STATUS.md.
This proposal traces both to GIS requirements and those outstanding items.

HousingLocation already stores WGS84 point revisions, optional decimal accuracy,
staff verification and supersession history. Services lock HousingUnit, enforce
expected revision IDs and preserve operation UUID idempotency. No authoritative
server boundary/version model exists. Frontend indicative Payahan geometry cannot
be promoted to an approved boundary. Staff verification remains separate.

## Native runtime findings and proposed operations

PostgreSQL is 18.4; postgres.exe PE machine is AMD64 (0x8664).
The active runner is .tools/python-embed/python.exe, Python 3.12.10 AMD64.
scripts/python.cmd prefers backend/.venv if present, otherwise embedded_runner.py.
That runner sets Python import paths, not native DLL directories. Settings gates
GeoDjango behind DJANGO_ENABLE_GIS and does not configure GDAL/GEOS paths.

The downloaded PG18 x64 ZIP SHA256 matches the handover:
`C24D2407B4A5B8A7511D8E6F400DE0BAC8C214D93323B409516EAB89BB474077`.
Its postgis.control declares 3.7.0. README.txt instructs copying its mirrored
directory tree into PostgreSQL and creating extensions. The root README.md
describes the optional US TIGER geocoder, not the bundle installation.
No PostGIS control file was found in the installed extension directory.

Eight bin destinations already exist: libcrypto-3-x64.dll, libcurl.dll,
libiconv-2.dll, liblz4.dll, libssl-3-x64.dll, libwinpthread-1.dll, libzstd.dll,
zlib1.dll. Filename overlap does not establish binary compatibility. Do not
overlay the bundle on the installed server. The archive retains Zone.Identifier;
no security marking was removed, extracted DLL was loaded or security setting
changed. Windows policy permission and binary authenticity remain unestablished.

The [PostGIS download documentation](https://postgis.net/documentation/getting_started/install_windows/released_versions/)
offers PG18 x64 ZIPs. This establishes the distribution route, not local trust.
[Django native library guidance](https://docs.djangoproject.com/en/5.2/ref/contrib/gis/install/geolibs/)
documents explicit GDAL_LIBRARY_PATH and GEOS_LIBRARY_PATH settings. Its tested
GDAL versions do not cover the bundle's currently advertised GDAL version;
actual DLL version and Django 5.2 compatibility need a load/transform test.

Proposed reviewable sequence, before any installed-server modification:

1. Obtain security-owner approval for binary provenance and Windows execution;
   preserve markings and stop on policy denial. Produce a file/hash/signature
   manifest and dependency/version inventory for the archive and PG binaries.
2. Stage a separate complete PG18 binary tree under ignored .local/gis-runtime,
   alongside an untouched backup of that staged tree. Extract the ZIP into a
   separate staging directory with traversal checks and retained markings.
3. Compare every overlapping file by hash/version/dependencies. Resolve each
   conflict explicitly before copying any approved files into the disposable
   runtime. Never copy into Program Files or touch the installed service.
4. Add process-only native DLL discovery using os.add_dll_directory with retained
   handles. Configure full paths to bin/libgdal-39.dll and bin/libgeos_c.dll in
   Django settings; configure GDAL_DATA to the inspected data directory and
   PROJ_DATA to share/contrib/postgis-3.7/proj containing proj.db. Verify actual
   archive paths first. Do not change machine PATH or registry.
5. Initialize a new SCRAM-authenticated loopback cluster with a free port, create
   a synthetic acceptance database, CREATE EXTENSION postgis only there, and
   inspect PostGIS_Full_Version(), GEOS/GDAL versions and CRS transforms.
6. Run spatial migrations/tests only against that disposable cluster. Stop it
   afterward. Rollback is process termination, removal of process configuration
   and archival/removal of explicitly verified disposable paths; retain logs.

The isolated route needs no intended administrator operation, but Windows policy
may require IT approval. Program Files writes, installed-service changes, machine
environment changes or security policy changes would require separate explicit
approval and are excluded. No backup/export or access to bims_dev is proposed.

## Proposed schema and migration

Add a GIS-only additive migration; do not backfill or reclassify existing points.

- BoundaryVersion: UUID, immutable version label, WGS84 MultiPolygon (normalize
  Polygon on ingestion), provenance/digest, approval actor/time, algorithm/CRS
  policy metadata. Validate nonempty valid geometry without silently repairing it.
- BoundarySelection: one configured barangay scope with a protected nullable FK
  to its active approved version and revision token. Lock this row during version
  activation and classification; do not invent barangay identifiers or geometry.
- LocationGeographicValidation: append-only protected location and boundary FKs,
  classification, reason code, algorithm version, metric policy, accuracy snapshot,
  actor/time and operation UUID. UNKNOWN may have no boundary FK.

Keep all location records and staff verification unchanged. Model/database
constraints enforce status/reason consistency, nonnegative finite accuracy at
input boundaries and unique idempotency IDs. Dedicated approve-boundary and
revalidate permissions must be explicit; generic administration is insufficient.
Approval provenance requires an actual GIS owner; synthetic approval fixtures
exist only in tests. Rollback leaves appended evidence archived rather than
destructively reversing populated tables. Migration rollback requires review.

## Classification contract

Reject nonfinite/out-of-range coordinates and negative/nonfinite accuracy on
write. Missing accuracy or no approved active boundary returns UNKNOWN with an
explicit reason; invalid legacy data likewise cannot produce a spatial claim.
Zero accuracy is a point, not missing information. No browser result is trusted.

Use PostGIS metric geography distance to the complete polygon boundary (including
hole rings), plus point containment. For a disk of radius r: distance to boundary
strictly greater than r with an interior center gives INSIDE; strictly greater
than r with an exterior center gives OUTSIDE; otherwise UNCERTAIN. Touching is
UNCERTAIN, including zero-radius points on rings. Validate Polygon/MultiPolygon,
holes, geodesic edge interpretation and numerical tolerance against PostGIS.
Record the algorithm and metric policy; CRS/distance policy must be accepted
before claiming authoritative production results. Do not buffer degrees or infer
residency, staff verification, jurisdiction or ownership.

## Proposed API and concurrency

Under /api/v1/gis/, add protected read endpoints for boundary versions and
paginated location-validation history. An explicit revalidate POST accepts
location UUID, expected current location UUID, expected active boundary UUID and
operation UUID. Return 201 for new evidence, 200 for matching retry, 409 for
changed payload/revision/boundary and 403 for missing permission. Return status,
reason, boundary version, algorithm version and derived stale flag. Missing
approved boundaries yield stored UNKNOWN evidence, never synthetic authority.

Use the same lock order everywhere: boundary-selection row, housing-unit row,
then location/evidence. Recheck current location and active boundary under locks.
Version activation changes only the selection and appends an audit event; old
evidence is stale by comparison, never silently rewritten. Revalidation is an
explicit bounded batch with per-item transactions and resumable operation IDs.
Audit creation, activation and validation in the same transaction.

Keep the existing offline location payload/idempotency contract unchanged. An
uploaded point is stored as unverified; server validation uses the active boundary
at processing time. Revalidation requests with stale expectations conflict. No
offline authoritative classification or silent queue rebasing is introduced.

## Affected files and acceptance

Proposed changes: backend/gis/models.py, a new migration, boundary/validation
service modules, serializers.py, views.py, config/urls.py, config/settings.py,
.env.example, an isolated native test runner and GIS test modules. Frontend
api/types and property/sync displays may expose classification/history separately
from verification after the API contract is approved. Update ARCHITECTURE,
DECISIONS, REQUIREMENTS_TRACEABILITY and IMPLEMENTATION_STATUS with implementation.

Test synthetic policy decisions independently of native libraries. Native PostGIS
tests must exercise inside/outside/touching, uncertainty crossings, zero/missing/
invalid accuracy, invalid coordinates/geometries, unapproved/absent boundaries,
holes, MultiPolygons, CRS/metric distances, stale results, concurrent activation
and corrections, authorization, audit rollback and offline retry idempotency.
Retain capture regression tests. Passing mocks cannot earn native acceptance.

No P7.3/P7.4 credit is awarded for this proposal: 30.5/40 = 76.25%, change 0.
