# Staff interface refresh — 2026-11-19

## Soft surface refinement — 2026-12-14

User-authorized presentation refinement under NFR-ACC/NFR-MNT. The existing
Payahan navy/teal palette and light/dark themes now use a softer canvas, gentler
surface contrast, rounded shared panels, and lighter ambient shadows. The
staff header keeps its translucent surface. Buttons, fields, navigation and
tables use short property-specific transitions. Sidebar changes use a smoother
220ms drawer curve. Dashboard distribution bars reveal and update through a
transform-only scale transition, avoiding animated width/layout recalculation;
selected summary cards lift by two pixels without moving surrounding content.
Reduced-motion preferences disable the transitions.

Implementation: `frontend/src/styles/theme.css`,
`frontend/src/pages/dashboard.css`, and `frontend/src/pages/Dashboard.tsx`. No
route, API, permission, workflow, data, dependency, or source-of-truth changes.
Figma was not needed for this focused frontend refinement.

Review notes:

| Before | After | Why |
| --- | --- | --- |
| Flat white panels against a cool gray canvas | Soft sage-gray canvas, layered raised surfaces, quiet border and shadow tokens | Adds visual grouping while retaining readable contrast and the existing palette |
| Cards had no shared hover feedback | Summary cards lift 2px on pointer hover using transform | Gives a small affordance without changing layout dimensions or animating paint-heavy properties |
| Buttons pressed with a vertical translation | Buttons press with a subtle scale transform | Keeps press feedback within the control's box and avoids layout shift |
| Controls used generic timing | Short, property-specific easing and reduced-motion overrides | Keeps feedback restrained and honors user motion preferences |
| Distribution bars animated their width | Bars animate `scaleX` with a left transform origin and a smooth 620ms ease-out | Avoids layout work and keeps data changes legible |

Validation: `npm.cmd run typecheck`, `npm.cmd run build`, and `git diff --check`
passed for the animation refinement. The build retains the existing
dynamic-import chunk warnings for `FamilyRegistry.tsx` and `Profiling.tsx`.
Frontend tests and browser/assistive-technology/device visual acceptance were
not run.

User-authorized visual refinement of the existing synthetic staff workspace.
Requirement references: NFR-ACC, NFR-MNT, ANA-002 presentation.

The shared interface now uses slate text, teal actions, light surfaces, consistent
spacing, and system fonts. Sidebar navigation has labeled sections, local Lucide
icons, and a clearer selected state. Account information and sign-out are grouped
in the header. The synthetic-data notice remains visible in a compact banner.

Overview places community totals before recent registrations in document order.
Summary cards use neutral backgrounds with readable values; recent profiles show
verification badges. Age groups retain the approved ranges and linked filters.
Registries, search controls, profile details, dialogs, and sign-in share the same
palette. Birthdate month/day/year controls use a compact grid with a typed year.
Dialog actions remain visible while scrolling the form.

Responsive styles provide five summary columns on wide screens, three on smaller
desktop screens, and two on mobile. Age groups use four or two columns. Small
screens retain the existing collapsible navigation and scrollable record tables.
Text labels, focus indicators, native dialog behavior and reduced-motion support
remain available. No external fonts, assets, or runtime dependencies were added.

Implementation: `frontend/src/styles/professional.css`, imported after the base
styles in `main.tsx`; navigation markup in `Workspace.tsx`; overview markup in
`pages/Dashboard.tsx`; birthdate layout classes and registry placeholder.

## Validation and limits

- `npm.cmd run typecheck`: passed.
- `npx.cmd vitest run --configLoader runner`: passed, 11 files / 42 tests.
- `npx.cmd vite build --configLoader runner`: passed.
- Headless Edge screenshot review could not complete in this environment because
  its graphics process failed. Desktop/mobile visual review, keyboard review and
  screen-reader acceptance remain outstanding; automated checks do not establish
  WCAG conformance.

Temporary synthetic preview entry files were removed. Backend authorization,
data storage, workflows and validation were preserved. Existing unrelated work
remains in the worktree. This increment is recorded in a dedicated frontend commit;
push requires explicit destination authorization following an automatic
approval-review rejection.

Final checks: targeted Prettier check passed; typecheck and production build passed again after the navigation CSS scope and search placeholder refinements.
