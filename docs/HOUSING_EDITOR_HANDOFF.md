# Housing metadata editor — 2026-12-10

The saved housing-unit profile now exposes **Edit housing details** for the
existing protected fields: housing label, house number, address and property type.
It uses `PATCH /api/v1/housing-units/{id}/`; no backend or schema change is needed.
Server capabilities remain decisive even when the editor is visible.

The editor sends only fields changed by the staff member. References, activity
status, occupants, household assignments, purok and location revisions are not
included in this patch. Existing unknown/missing property types remain unchanged
unless staff explicitly selects a supported choice. Normal server validation and
audit behavior apply; the frontend does not assert official verification.

CSRF preparation and PATCH share an abort signal. Leaving during CSRF cannot
start a late write; a late response cannot update another screen. An already
committed request cannot be undone by cancellation. Failed saves retain the draft,
and ambiguous failures ask staff to review the current server record before retry.
Cancel editing discards only the unsaved form. Metadata and purok saves cannot run
simultaneously from this profile. A successful edit updates the profile heading
and saved details without a full reload.

Occupancy is an independent authorized read. A failed/denied occupancy read now
shows Unavailable and a retry action while keeping the permitted housing profile
and editor available. Missing relationship access is not presented as zero
households, a physically vacant property or a missing housing record.

The existing metadata endpoint does not expose an optimistic revision token.
Changed-field PATCH avoids resending unrelated stale fields, but concurrent
updates to the same field remain last-write-wins. No stronger conflict guarantee,
automatic rebase, archive policy or location history behavior is implied.

## Verification commands

From `frontend`:

```powershell
npm.cmd run typecheck
npm.cmd test -- src/features/housing/HousingDetailsEditor.test.tsx src/features/housing/HousingRegistry.test.tsx src/features/profiling/RegistryIntegration.test.tsx --maxWorkers=1
npm.cmd run build
```

From the repository root:

```powershell
node scripts/check_pwa_browser.mjs --responsive
node scripts/check_pwa_browser.mjs
git diff --check
```

The responsive harness now opens the actual housing detail/editor at seven
viewport widths against synthetic API responses and checks control bounds. Its
390px screenshot is `.local/housing-editor-390.png` (ignored local artifact).
The browser does not patch the running demonstration database.

TypeScript passed. The consolidated affected regression passed **20 tests /
three files in 18.33s**: nine new editor cases, seven housing registry cases and
four existing household integration cases. The first combined run passed 19/20;
the existing household-move case timed out waiting for its refreshed summary.
It passed in isolation (1 passed, 3 filtered) and in the unchanged consolidated
rerun. No assertion or security requirement was relaxed.

Production build passed (33.95s on the first build); initial JS remains 409.92 kB
and the deferred Workspace is 164.36 kB. No chunk exceeds 500 kB. Changed housing
files passed Prettier and Git whitespace checks. Browser coverage initially found
a legacy housing-detail overflow at 320px; header stacking and form sizing were
corrected. The final responsive mode passed all seven widths, including the
opened housing editor, and the production PWA shell/cache mode passed. Final
build passed in 16.94s. No unrelated full backend/frontend suite was repeated;
existing registry integration was included. No lint/test:e2e package scripts are
configured; the existing Edge acceptance harness was used.

## Scope and remaining acceptance

No backend file, GIS dashboard contract, native test, running service, demonstration
database, migration, seed, public deployment, push or merge is changed by this
increment. Preserve the other terminal's in-progress GIS snapshot work.

Physical phones, trusted HTTPS rollout, real network-loss behavior and production
acceptance remain pending. The weighted tracker stays **78.75% (31.5/40)**,
previous **78.75%**, change **0 percentage points**; this is implementation work
inside the already credited registry scope.
