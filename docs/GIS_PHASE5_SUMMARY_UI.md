# Phase 5 database coverage display

Date: 2026-11-30 (Asia/Manila). Overall implementation remains **53% (21/40)**;
Phase 5 remains **50% (2/4)**. The server summary contract was already credited
under P5.2. Displaying it does not resolve native GIS or full reporting gates.

The property explorer now reads the protected
`GET /api/v1/housing-locations/property-summary/` response when GIS is enabled.
A separate **Database property coverage** section shows mapped/total,
completion, unmapped, verified, pending, rejected and review counts. Its text
explains that the figures share one database query and can differ from the
separately loaded map and directory if records change during loading. Denied or
failed summary reads show **unavailable**; loaded property records remain
visible. GIS-disabled views do not request the endpoint. Refresh starts a new
read and clears the previous summary. No summary or personal data is cached.

Synthetic component and isolated browser fixtures cover successful and denied
reads at mobile and desktop widths. No schema, permission or dependency changed.
The database aggregate still needs native PostGIS integration tests, and this
display does not establish a cross-domain snapshot, boundary jurisdiction,
vacancy, or production/mobile acceptance.

Validation passed: `npm.cmd run typecheck`,
`npx.cmd vitest run --configLoader runner --maxWorkers=1` (**194 tests in 41
files**), `npm.cmd run format:check`,
`npx.cmd vite build --configLoader runner`, and
`node scripts/check_pwa_browser.mjs --properties` at 320/390/768/1280px with
synthetic APIs. The existing bundle size advisory remains. The initial format
check identified two changed component files; they were formatted and the
check passed on rerun. Backend Ruff, Django check and migration drift check
also passed; no backend implementation file changed in this increment.
