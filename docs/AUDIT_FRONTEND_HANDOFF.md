# Audit frontend continuation — 2026-12-10

Activity Log now hides previously loaded events when a feed refresh fails.
It offers the existing retry flow without displaying stale rows beneath a denial
or service error. React Query cancellation reaches the audit API request; leaving
the screen or replacing a query cancels obsolete work. An authorized empty feed
remains distinct from an unavailable feed.

Clear filters resets draft search/action/staff/dates, date-validation errors and
pagination to page one. Existing filter names, ordering, pagination and server
authorization are unchanged. The filter layout now adapts to available width.

Valid UUID targets for residents, households, families and housing units link to
their existing staff routes. Events still display the original target type/ID.
Unknown types, malformed IDs, health and case targets remain identifiers without
links. Destination APIs independently authorize reads; a link grants no access.
No additional record/name lookup, private metadata rendering, audit export,
resident export or report contract was introduced.

## Checks

From `frontend`:

```powershell
npm.cmd run typecheck
npm.cmd test -- src/features/audit/ActivityLog.test.tsx --maxWorkers=1
npm.cmd run build
npx.cmd prettier --check src/features/audit/ActivityLog.tsx src/features/audit/ActivityLog.test.tsx src/features/audit/api.ts src/features/audit/recordLink.ts src/features/audit/audit.css
```

TypeScript passed. All **13 audit tests passed in 6.91s**, including cancellation,
cached-data removal after failure, retry, filter/date/page reset and allowlisted
record links. No test requirement was relaxed. Production build and TypeScript
passed; final build completed in 9.24s. Initial JS remains 409.92 kB and no chunk
exceeds 500 kB. Prettier, harness syntax and Git whitespace checks passed.
Responsive production-browser acceptance passed at all seven widths, including
the audit event destination and 44px record-link touch targets. The PWA shell/cache
mode also passed. No unrelated full frontend or native backend suite was repeated;
no lint/test:e2e package scripts are configured.

Production browser commands from repository root:

```powershell
node scripts/check_pwa_browser.mjs --responsive
node scripts/check_pwa_browser.mjs
git diff --check
```

The responsive harness now includes a synthetic audit event and checks its
household destination at seven viewport widths. It does not read from or write
to the running demonstration database. Screenshot: `.local/phase3-audit-390.png`
(ignored local artifact). Browser simulation does not replace physical phones.

## Scope

This increment changes only the audit frontend, its existing read API wrapper,
browser acceptance and matching documentation. It preserves the other terminal's
Property Explorer/GIS changes. No backend permission, audit serializer, endpoint,
database, migration, running service, public deployment, push or merge changed.

Overall implementation remains **78.75% (31.5/40)**, previous **78.75%**, change
**0 percentage points**. This improves the existing accountability workspace;
physical-device, trusted HTTPS, official GIS and production acceptance remain open.
