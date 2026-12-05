# Phase 6 physical-property location entry

Date: 2026-11-30 (Asia/Manila). Overall implementation **54% -> 55%**
(21.5 -> 22/40); Phase 6 **50% -> 63%** (2 -> 2.5/4). P6.4 receives partial
credit for online manual capture, correction and verification. Offline field
collection and physical-device/native GIS acceptance remain pending.

In `/gis/properties`, authorized staff can select a physical housing unit,
including one without household links. **Map property location** starts a new
manual selection; **Correct property location** starts from a current point or
lets staff choose a replacement for a rejected/invalid revision. The map click
or draggable draft pin sets proposed coordinates. Staff review the coordinates,
enter a required source and optional accuracy in meters, then explicitly save.
The direct API writes an unverified revision with the expected current revision
ID. Stale edits return 409 and ask staff to refresh. **Verify current location**
is a separate action for an unverified revision. No browser GPS position is
saved by this flow. A displayed boundary does not validate jurisdiction.

The GIS configuration exposes `can_edit_properties` only when storage is enabled
and the staff member has GIS add/change/view plus housing-unit view permission.
The direct create and verify routes enforce their required read/change
permissions on the server. The editor is hidden for inactive properties,
unknown/unreadable location state and multiple
current revisions. It accepts rejected or invalid single revisions for manual
correction using their actual revision ID. Successful saves refresh database
records; failed reads and writes do not substitute sample data.

No migration, dependency, real resident data or production deployment changed.
Synthetic component/API tests cover manual selection, exact write payload,
unlinked property capture, rejected revision recapture and verification. A
PostGIS integration assertion covers add-only denial. Native GIS and an
isolated database are unavailable here, so that assertion remains unexecuted.

Validation: backend Ruff lint/format, Django check, migration drift and OpenAPI
schema generation passed; available backend pytest **113 passed, 15 deselected**.
Frontend typecheck, **197 tests in 41 files**, Prettier, production build and
isolated Edge property checks at 320/390/768/1280px passed. The browser check
confirmed one explicit synthetic correction write and no automatic write.
The existing bundle size advisory remains. The first frontend format check
identified changed files; they were formatted and the rerun passed.
