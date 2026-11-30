# Phase 6 registry and map navigation

Date: 2026-11-30 (Asia/Manila). Overall implementation **56% -> 58%**
(22.5 -> 23/40); Phase 6 **75% -> 88%** (3 -> 3.5/4). P6.2 two-way map
navigation reaches implementation credit. P6.4 remains partial because offline
field capture, native GIS and physical-device acceptance are unfinished.

The property map's protected family list links to `/families?family=<id>`.
The family registry opens that selected database family and links to its
household map. A database resident profile links each **current**, effective-
dated household membership to the household map. Historical memberships
remain labeled history and do not imply a current location; local sample
residents do not get database map links. Existing housing-unit and household
profile map links remain available. A link selects a record and does not assert
that its point is present, verified or within an official boundary.
The resident profile reads all authorized membership pages, including a current
membership that follows a page of historical records.

No schema, endpoint, permission, dependency or real record changed. Tests cover
family deep links, map-to-family links, current versus historical resident
memberships and sample isolation. Validation passed: frontend typecheck, **202
tests in 43 files**, Prettier, production build and isolated synthetic Edge
property and responsive checks at 320/390/768/1280px. Backend Ruff, Django
check, migration drift and the available non-database pytest subset passed:
**113 tests, 15 deselected**. Changed frontend files were formatted and the
rerun passed. The repository has no frontend `lint` script. The existing
>500 kB bundle advisory remains. Native PostGIS and physical-device acceptance
remain pending.
