# Protected boundary availability — consolidation checkpoint

`GET /api/v1/gis/boundary-status/` is registered only with native GIS enabled.
It reuses `GeographicValidationPermission`, including explicit read capabilities,
active account checks and restricted-role exclusions. It returns the selected
approved boundary's version/digest/IDs and selection revision, not its geometry.
Unconfigured scope, absent selection/boundary, unapproved scope or unsupported
algorithm/measurement/tolerance policy stays unavailable. No indicative polygon
or default tolerance is substituted. Private API cache middleware still applies.

Property Explorer fetches this status only for GIS-enabled configurations and
cancels it with the existing workspace load. Denial/network failure remains
unavailable. The status explicitly distinguishes the indicative displayed outline
from the authoritative server selection. No boundary activation or new policy is
created by viewing this information.

Full consolidation validation passed: 437 frontend cases, 492 native PostGIS
cases, TypeScript/build and production browser modes. These include the prior
22 focused GIS and three boundary-status cases. Native tests use fresh disposable
clusters, never the operational demonstration database.

OpenAPI validation found a separate confirmed annotation defect: point geometry
was inferred as a string. The serializer now explicitly documents the existing
GeoJSON Point object and its two numeric coordinates. `gis/test_schema.py` verifies
the generated schema. Wire data, location revision and permission behavior did
not change; no model/migration changes were needed.

System/schema/migration checks pass. Deployment check still warns about HSTS and
HTTPS redirect policy; no security setting was changed to silence warnings.
Official boundary data, tolerance approval, real-device and production acceptance
remain pending. See CONSOLIDATION_REPORT.md for source reconciliation and scoring.
