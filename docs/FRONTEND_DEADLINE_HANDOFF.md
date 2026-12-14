# Frontend demonstration handoff — 2026-12-09

Scope: complete the existing staff frontend's critical registry and demonstration
flows while a separate terminal owns backend completion. No backend files, API
contracts, database schema, migration, server configuration or security policies
were changed in this frontend increment.

## Completed behavior

- Resident and household directories now expose **Refresh records**, with loading,
  retry and failure states. Fresh results replace stale saved rows rather than
  retaining old labels. Failed reads remove previously loaded server records;
  they do not present an authorized empty result. A cold direct link waits for
  the initial read before saying a record was not found.
- Household assignment and family creation refresh the parent household summary
  and relationship state. The directory's Housing column displays the actual
  linked property label, rather than an unsupported material field.
- Direct family links select that family as the default assignment target.
  Family filters have a recoverable empty state and include household labels.
  Failed registry refresh clears old rows without claiming zero families.
- Household assignment loading has explicit retry. Changing households aborts
  old reads and pending writes. Family, assignment, housing creation and recorded
  purok mutations carry AbortSignal through CSRF and mutation requests; leaving
  before CSRF completion cannot start a late write. Resident detail reads reset
  on record change and cancel both membership and audit requests.
- Housing creation exposes the backend's existing property choices: Private home,
  Rental property, Boarding house and Other. Directory/detail views display the
  stored choice; missing/unknown choices remain Not recorded. No building-use
  inference, new field or geographic classification was introduced.
- Reports cancel on query cancellation and hide cached aggregates/disable export
  after a failed refresh until a successful retry.
- Staff settings now explain saved server records, PIN/device-lock requirements,
  offline expiry and manual synchronization, with direct links to the approved
  workspaces. Obsolete sample-reset controls and misleading reload/sign-out
  descriptions were removed from the staff shell. Preview fixtures remain usable
  by isolated presentation tests.
- Production responsive browser coverage now also includes Reports, Settings and
  the approved printable form directory.

## Executed validation

From `frontend`:

```powershell
npm.cmd run typecheck
npm.cmd test -- --maxWorkers=1
npm.cmd run build
npm.cmd test -- src/features/profiling/RegistryIntegration.test.tsx --maxWorkers=1
```

Results: TypeScript passed; full frontend **405 tests / 67 files passed** in
112.21 seconds. Final cross-screen integration and presentation follow-up passed
29 tests / two files in 20.59 seconds, including four additional integration cases.
These are **409 distinct frontend cases across separate runs**, not 409 cases in
one full-suite execution. Production builds and TypeScript checking passed,
including after the relationship-availability and printable-form layout fixes.
At this integration checkpoint the main JS chunk was 595.13 kB (180.90 kB gzip).
The subsequent startup-loading refinement below removes that size advisory.
Only changed frontend files were formatted using the installed Prettier tool.
There is no configured lint or test:e2e package script.

Targeted iteration caught two preview regressions from attempting to change
effective-period display semantics. That unrelated change was removed; the
existing archive/family behavior passed its 25 presentation tests afterward.
One test-only TypeScript parameter cast was corrected. The final full regression
passed without weakening archive, family ownership, permission or history tests.

Production-build Edge checks, from repository root:

```powershell
node scripts/check_pwa_browser.mjs
node scripts/check_pwa_browser.mjs --offline-records
node scripts/check_pwa_browser.mjs --mobile-field
node scripts/check_pwa_browser.mjs --properties
node scripts/check_pwa_browser.mjs --responsive
```

These use isolated desktop browser profiles, the actual `frontend/dist` and
synthetic API responses. They do not write to the running demonstration database.
PWA shell/cache, offline records, mobile field and property GIS modes passed.
The expanded responsive mode caught a 320px forms-directory overflow; the CSS
fix passed all seven widths. Visual screenshot review additionally caught a
compressed forms heading; its layout now explicitly stacks the heading content
and the browser harness asserts readable heading width. The final responsive
rerun passed all seven widths, including form directory/detail, settings and
reports. The final production shell/cache rerun also passed. Screenshot review
confirmed the form heading now stacks at readable full width at 390px. Browser
screenshots remain ignored local artifacts (`.local/phase3-forms-390.png` and
`.local/phase3-settings-390.png`).

## Demonstration sequence

1. Use the agreed private trusted HTTPS origin and sign in with an authorized
   synthetic demonstration account. Do not disable certificate checks.
2. Open Overview, then Residents. Use Refresh records after the backend terminal
   completes any separately approved data preparation.
3. Open Households and a saved household. Verify the linked housing property,
   current members and families; demonstrate a permitted existing dated action.
4. Open Families through a saved household/family link; demonstrate search and
   inspect retained history. Same-day family reassignment restrictions remain
   enforced by the server.
5. Open Housing units, inspect property type and related households, then use
   View on property map or Capture in field workspace.
6. Review the saved/unverified location, history and geographic availability.
   Missing official boundary or policy remains unavailable/unknown.
7. Prepare a synthetic encrypted offline copy in Field workspace. Reopen offline,
   unlock with the app PIN and queue a capture. Reconnect, review and explicitly
   upload through Location sync. Locking preserves the encrypted queue.
8. Open Reports and an approved printable barangay form. Settings links explain
   offline preparation and manual upload without a misleading data-reset action.

## Limits and progress

The separate backend terminal owns endpoint completion, family-count aggregate
availability and any approved seeding. This frontend increment neither invokes
seed_demo nor claims live authenticated acceptance against unfinished endpoints.
No backend services were restarted, migrations run, public deployment performed,
or changes pushed/merged.

Physical Android/iOS trusted certificate installation, installation, real GPS,
network-loss/reopening and multi-device acceptance remain necessary. Production
PWA assets must be served by the agreed static-build HTTPS gateway; the existing
Vite development origin does not register the production worker. See
[DEMO_READINESS_2026-12-09.md](DEMO_READINESS_2026-12-09.md) for gateway configuration
and certificate limitations.

4Ps and unapproved legal/health workflows are not invented to fill placeholders.
Official boundaries, geographic tolerance policy and production/privacy approval
remain unresolved. Overall tracker completion stays **78.75% (31.5/40)**,
previous **78.75%**, change **0 percentage points**. Functional frontend regression
is evidence of implementation, not physical or production acceptance.

## Startup loading refinement — 2026-12-10

`App` defers the main staff Workspace import until the session permits that
workspace, showing an accessible loading state during the import. Healthcare
and dedicated field routing, account keys, server permissions and offline vault
behavior are unchanged. This is a download optimization, not an authorization
boundary. The production shell generator already includes all emitted JS/CSS
chunks, including the deferred workspace, in its public-code cache allowlist.

Executed from `frontend`:

```powershell
npm.cmd test -- src/App.access.test.tsx --maxWorkers=1
npm.cmd run build
npx.cmd prettier --check src/App.tsx
```

All 12 access/session tests passed in 5.31 seconds. TypeScript and production
build passed (12.76 seconds). Initial JS decreased from 595.13 kB to **409.92 kB**,
about **31% smaller** (gzip 131.62 kB); the deferred workspace is 160.35 kB.
Initial CSS is 32.80 kB, with 40.56 kB deferred workspace CSS. No emitted chunk
exceeds 500 kB, and the previous Vite chunk advisory is gone. This measures build
output, not physical-phone startup latency. Overall completion remains 78.75%,
change zero. No backend files or runtime services were changed.

All five existing production-browser modes passed again after this change:
shell/installability/cache update, encrypted offline records and queue/expiry,
dedicated mobile field entry, property GIS and responsive staff routes. This
confirms the emitted lazy code/CSS remain available in the prepared public shell.
Tests use synthetic APIs and isolated desktop profiles, not live staff records
or physical phones. Prettier and Git whitespace checks also passed.
