# Phase 3: responsive staff interface

Date: 2026-11-30, Asia/Manila. User authorized the next phase after Phase 2;
work resumed after the date/context interruption with a clean worktree.

**Overall implementation: 44% -> 49% (17.5 -> 19.5 / 40 credits).**
**Phase 3: 88% (3.5/4 checkpoints).** P3.1..P3.3 are implemented and tested;
P3.4 is partial because the online field workspace/status exists but the later
synchronization center does not. Physical-device acceptance remains separate.
Phase 2's official-boundary review gate remains pending, not waived by UI work.

## Behavior and files

- `components/StaffNavigation.tsx` extracts the existing navigation without a
  desktop redesign. Mobile disclosure supports Escape with focus return,
  outside-pointer closing, closing on route selection and focus on main content.
  Selecting the current page also avoids leaving focus on a hidden link.
  Modified/new-tab clicks preserve browser behavior. The navigation is a
  disclosure, not a modal focus trap. Workspace sidebar CSS now targets only its
  direct child aside, leaving resident detail/photo panels to their own styles.
- `features/field/FieldWorkspace.tsx` adds **Field workspace** at `/field`, with
  summary cards from the existing authorized `/api/v1/overview/` response,
  its reporting date, refresh/error handling and links to resident, household,
  family and housing-map routes. Failed queries do not become zero or sample
  totals. Its compact availability disclosure states online-only records and
  the absence of GPS capture, offline surveys and a synchronization queue.
- `styles/responsive.css` preserves existing typography/colors and adds touch
  targets, readable form controls, wrapping toolbars/actions and bounded small-
  screen layouts. It explicitly covers the resident form's full-page portal,
  which lives outside the normal staff workspace. Map zoom controls are 44px
  on narrow screens; existing map actions and server permissions are unchanged.
- `FamilyRegistry.tsx` adds a labeled keyboard-focusable horizontal table region,
  scrolling guidance and better label/control spacing. Long family/household
  names stay within the page. Existing family CRUD/history semantics are unchanged.
- `Workspace.tsx` uses the navigation component and adds the field route/link.
  `main.tsx` loads responsive overrides; the shell worker includes `/field`
  among known app routes. API responses still remain outside worker caches.
- `scripts/check_pwa_browser.mjs --responsive` extends the existing isolated
  browser helper with explicitly synthetic staff/API fixtures, viewport checks
  and screenshots. Default PWA regression mode retains its original checks.
- Component tests cover navigation keyboard/focus behavior, field summary source
  and denied-load behavior. `App.access.test.tsx` confirms health-only accounts
  cannot render the main workspace at `/field`, as well as `/residents`.

No dependencies installed, backend/schema migrations, new permissions,
GPS/geofencing, offline records or synchronization behavior were introduced.
No counts, coordinates, official boundaries or field survey classifications were
invented. Existing source/assets/record workflows remain in the same application.

## Executed validation

| Command | Result |
|---|---|
| `npm.cmd run typecheck` in `frontend` | Passed |
| `npx.cmd vitest run --configLoader runner --maxWorkers=1` | Final pass: 37 files / 173 tests |
| `npx.cmd vite build --configLoader runner` | Passed; existing >500 kB bundle advisory remains |
| `npm.cmd run format:check` | Passed |
| `npx.cmd prettier --check ../scripts/check_pwa_browser.mjs` | Passed after formatting the helper |
| `node scripts/check_pwa_browser.mjs --responsive` from root | Passed: 32 synthetic authenticated route/viewport combinations across 320/390/768/1280px; no document overflow; loaded household/family tables; resident portal/control bounds; mobile disclosure/Escape/focus; 44px navigation and map zoom targets; field aggregate response |
| `node scripts/check_pwa_browser.mjs` | Passed: manifest/installability, offline shell, API-cache exclusion, waiting updates, unsaved-input and pending cache/IndexedDB preservation, natural activation/cleanup and static fallback |

The initial responsive test expected a heading inside `.content` on the resident
entry route; that form intentionally renders in a full-page portal. The helper
now recognizes and measures the portal directly rather than skipping that route.
The new responsive styles also cover that portal's controls. No application
validation was weakened to make a test pass.

Backend regression checks also passed; no backend implementation changed:

| Root command | Result |
|---|---|
| `.\scripts\python.cmd -m ruff check backend` | Passed |
| `.\scripts\python.cmd scripts/test_backend.py -q -m 'not django_db' --ignore=common/tests.py --ignore=audit/tests.py --basetemp=../.local/pytest-responsive-phase3` | 112 passed, 11 deselected; PostgreSQL-dependent classes excluded explicitly |
| `.\scripts\python.cmd scripts/dev.py check` | Passed |
| `.\scripts\python.cmd scripts/dev.py makemigrations --check --dry-run` | No changes detected |
| `.\scripts\python.cmd scripts/check_migration_history.py` | Passed |
| `scripts/check_family_api.py`, `check_resident_api.py`, `check_staff_roles.py`, `check_house_number.py`, `check_resident_profiles.py`, each through `.\scripts\python.cmd` | All five passed; synthetic changes rolled back; profile-photo check uses temporary private storage |
| `git diff --check` | Passed; staged check required before commit |

Screenshots inspected at 390px: ignored `.local/phase3-field-390.png` and
`.local/phase3-families-390.png`. Visual review led to more readable family
search spacing and a compact field-availability disclosure. Screenshots use
synthetic data and are not committed.

## Run and remaining acceptance

Use `RUNNING.md` / `PWA_FOUNDATION.md` for backend startup and local production
preview. Sign in with an appropriately authorized staff account and select
**Field workspace**. Install/update behavior still requires the built app; Vite
development does not register the shell worker.

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System\frontend
npm.cmd run typecheck
npx.cmd vite build --configLoader runner
npm.cmd run preview -- --configLoader runner --port 4173
# In another terminal, after building:
Set-Location ..
node scripts/check_pwa_browser.mjs --responsive
node scripts/check_pwa_browser.mjs
```

Browser tests use isolated headless desktop Edge with synthetic API responses,
not the user's live staff session/database, and required sandbox escalation to
launch. They do not establish physical Android/iPhone compatibility, screen-reader
conformance, GPS behavior, production HTTPS LAN deployment or actual offline-data
synchronization. Full PostgreSQL pytest still requires a provisioned isolated
test database; native GIS still requires GDAL/PostGIS. General ESLint/Playwright
scripts remain absent. No deployment or GitHub push was performed.
