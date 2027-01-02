# Accessibility Acceptance Checklist (B06-QA-03 / WCAG 2.2 AA)

Date: 2027-01-02 (Asia/Manila).

## Automated baseline coverage (passing in CI / local Vitest)

`frontend/src/a11y.phases.test.tsx` verifies the following baseline checks on
`Reports`, `HealthWorkspace`, `AppointmentsPage`, `CasesPage`, and
`MigrationPage`:

- Single semantic `<h1>` heading present.
- Every rendered `<button>` declares an explicit `type` (`button` or `submit`)
  and has a non-empty accessible name.
- Every visible `<input>`, `<select>`, and `<textarea>` has an explicit label,
  wrapping `<label>`, or `aria-label` / `aria-labelledby`.
- Status and error messages use `role="status"` or `role="alert"`.
- CSS baseline (`health.css`, `migration.css`, `appointments.css`, `cases.css`)
  adds visible `:focus-visible` outlines and `min-height: 44px` touch targets on
  interactive controls.

## Manual verification checklist (Pending sign-off)

Automated DOM checks do **not** constitute WCAG 2.2 AA certification. Complete
and sign off each item on real desktop and mobile devices before release:

- [ ] **Keyboard navigation:** Complete full workflows on every route using
  `Tab`, `Shift+Tab`, `Enter`, `Space`, and `Escape` with zero focus traps and
  visible focus indicators.
- [ ] **Screen reader verification:** Walk through login, Overview, Residents,
  Households, Families, Housing, GIS, Field/Sync, Health, Appointments, Cases,
  Reports, and Data Migration using NVDA (Windows) and VoiceOver (iOS) /
  TalkBack (Android). Confirm headings, labels, alerts, and table headers read
  accurately.
- [ ] **Color contrast:** Measure text, muted labels, status badges, borders,
  and buttons in both Light and Dark themes (`>= 4.5:1` normal text, `>= 3:1`
  large text and UI components).
- [ ] **Zoom & reflow:** Verify 200% zoom and 320px CSS-width reflow without
  clipped controls or horizontal page scrolling.
- [ ] **Reduced motion:** Enable OS `prefers-reduced-motion: reduce` and confirm
  transitions and drawer animations are suppressed.
- [ ] **Touch targets on physical devices:** Confirm all primary buttons, map
  controls, and form inputs are comfortably tappable on Android Chrome and iOS
  Safari.
