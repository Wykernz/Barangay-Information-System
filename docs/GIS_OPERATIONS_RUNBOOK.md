# Phase G — Authoritative GIS Operations Runbook

This runbook defines the exact, repeatable procedure to onboard **officially
reviewed** barangay boundary and hazard datasets once supplied by their
authorized owners (`B06-GIS-01..04`). Do **not** invent coordinates, tolerances,
or hazard classes.

## 1. Required external inputs (`B06-GIS-01`)

Before running any import:

1. Single-feature GeoJSON `FeatureCollection` (`Polygon` or `MultiPolygon`),
   CRS `EPSG:4326` (no legacy/nested `crs` declarations), `<= 10 MiB`.
2. Complete metadata: `name`, `source_agency`, HTTPS `source_url`, ISO
   `source_date` (`YYYY-MM-DD`), HTTPS `licence_url`, and `status`.
3. Approved scope key, boundary version, source version, staging review
   reference, metric policy version/acceptance reference, and finite nonnegative
   tolerance (`--tolerance-m`) signed off by the GIS owner.
4. Optional sourced flood/fire hazard GeoJSON files matching
   `frontend/public/maps/hazards/manifest.json` (`version: 1`).

## 2. Pre-import static validation (Windows or Linux, no GDAL required)

```powershell
backend\.venv\Scripts\python.exe scripts\check_gis_datasets.py `
  --boundary path\to\official_boundary.geojson `
  --hazards-manifest frontend\public\maps\hazards\manifest.json `
  --maps-root frontend\public
```

This checks file size, UTF-8 JSON, metadata completeness, HTTPS URLs, closed
WGS84 rings, and hazard legend-to-feature `risk_class` integrity, and prints
SHA-256 digests. Passing this step does **not** approve or activate a boundary.

## 3. Native PostGIS dry-run and draft registration (`B06-GIS-02`)

Run inside the native PostGIS environment (`DJANGO_ENABLE_GIS=true`):

```bash
python manage.py import_boundary /path/to/official_boundary.geojson
```

After reviewing the dry-run output, explicitly register an immutable **draft**
(never auto-approved or auto-activated):

```bash
python manage.py import_boundary /path/to/official_boundary.geojson \
  --apply \
  --actor "<active-username>" \
  --scope "<approved-scope-key>" \
  --boundary-version "<boundary-version>" \
  --source-version "<source-version>" \
  --staging-review "<review-reference>" \
  --metric-policy-version "<metric-policy-version>" \
  --metric-acceptance "<metric-acceptance-reference>" \
  --tolerance-policy-version "<tolerance-policy-version>" \
  --tolerance-m "<nonnegative-decimal>" \
  --confirm-database "<exact-database-name>"
```

## 4. Explicit GIS capabilities (`B06-GIS-02`)

Assign explicit GIS capabilities separately via the approved administration
workflow. Generic `is_superuser` or `Barangay Administrators` membership does
**not** bypass boundary approval/activation capability checks.

## 5. Approval, activation & revalidation (`B06-GIS-03`, `B06-GIS-04`)

1. Approve the draft boundary using the protected GIS boundary service/API.
2. Activate the approved boundary version for the configured scope.
3. Revalidate existing housing locations against the newly activated boundary
   and confirm stale evidence is flagged without deleting prior history.
4. For hazard layers (`B06-GIS-04`), confirm `manifest.json` lists only
   reviewed files with `review_authority` populated for `locally_reviewed`
   layers, and visually inspect legends and attribution in `/gis/properties`.
