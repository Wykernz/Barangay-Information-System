# GIS Functional Acceptance

Date: 2026-12-11

## Scope

This report records functional development and acceptance of the
BIMS property GIS, dedicated mobile fieldwork and encrypted offline
location synchronization workflows.

It does not certify production readiness or official geographic
jurisdiction.

## Delivered functionality

- Protected boundary import with dry-run and draft registration.
- Explicit housing and location read permission enforcement.
- Property map search, filtering, selection and location history.
- GPS and manual capture with explicit review before save.
- Ash & Pencil desktop GIS and mobile fieldwork refinements.
- Task-oriented offline preparation and synchronization.
- Encrypted offline queue and expected revision preservation.
- Property-specific conflict handling and foreground retry.
- Clear local-save, upload, restriction and error presentation.
- Responsive browser acceptance across desktop and mobile widths.

## Automated acceptance

| Check | Result |
|---|---|
| Backend regression | 535/535 passed |
| Frontend regression | 442/442 passed |
| Combined regression | 977/977 passed |
| Frontend test files | 70/70 passed |
| Standard PWA browser acceptance | Passed |
| Property explorer browser acceptance | Passed |
| Responsive browser acceptance | Passed |
| Offline records browser acceptance | Passed |
| Mobile fieldwork browser acceptance | Passed |
| TypeScript | Passed |
| Prettier | Passed |
| Production build | Passed |
| Git whitespace validation | Passed |

Backend regression used committed revision
3d2d99266869d726b1c45af2895d7759be1ead86
in a fresh Linux-native workspace.

PostgreSQL 18 and Python 3.13.5 were used. The isolated synthetic
database cluster stopped successfully after testing.

The frontend regression and browser acceptance included the
latest uncommitted GIS interface changes.

Browser fixtures use synthetic API responses and do not replace
live-server or physical-device acceptance.

## Live Android synchronization

A physical Android browser demonstrated a queued location upload.

Observed results:

- Uploaded operations: 1.
- Revision conflicts: 0.
- Dependent operations retained: 0.
- Selected operations remaining: 0.

Read-only database inspection confirmed:

- Exactly one current location revision.
- Uploaded coordinates match the stored location.
- A new revision was created.
- Previous revision remains preserved.
- Previous revision links to the current revision.
- Staff verification status remains unverified.
- Geometry uses SRID 4326.

No resident identifiers, property identifiers, credentials or
captured coordinates are included in this report.

The test property's synthetic-data status was not independently
established. No further record writes are required for visual
acceptance.

## Physical phone visual acceptance

Operator-confirmed checklist: 8/8.

- GPS and manual capture controls accessible.
- GPS review action fully visible.
- Manual positioning review action fully visible.
- Map remains usable during capture.
- Property details expandable.
- Ash & Pencil synchronization presentation.
- Neutral geographic permission restriction.
- Bottom navigation does not obstruct capture controls.

This is operator-confirmed visual acceptance, not an independent
physical-device test report.

## Geographic validation readiness

Read-only inspection of the demonstration database confirmed:

- Active administrator and superuser account.
- No explicitly assigned geographic read permissions.
- No configured geographic validation scope.
- Zero registered boundary versions.
- Zero approved boundaries.
- Zero active boundary selections.

The geographic authorization restriction is expected under the
existing explicit permission policy.

Ordinary property capture and synchronization remain independent
of authoritative geographic classification.

No permissions were granted, official boundary approval invented
or authoritative boundary activated during this acceptance.

## Remaining requirements

- Official boundary provenance, review and approval.
- Approved measurement and tolerance policy configuration.
- Operational scope-specific authorization.
- Actual disconnected capture and reopening on physical devices.
- Physical iOS acceptance and real network interruption testing.
- Operational HTTPS trust and managed-device acceptance.
- Production deployment, backup and recovery acceptance.
- Reconciliation of historical weighted completion scores.

## Publication

At the time of this report, final commit and upstream Main
integration remain pending.

The latest development branch is
feature/offline-security-finalization.

Do not publish database contents, private media, environment
credentials, encrypted device records or local test artifacts.
