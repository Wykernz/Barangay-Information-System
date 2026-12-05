# Idempotent direct housing-location writes

The protected `POST /api/v1/housing-locations/` endpoint accepts an optional
`operation_id` UUID. A queue must generate it once for a location command and
send the same ID with every retry. The UUID becomes the new revision's primary
key. Existing online clients may omit it; their behavior is unchanged.

Under the housing-unit row lock, a retry returns the original revision only
when its actor, housing unit, expected previous revision, coordinates, source,
collection method, CRS and accuracy match the stored write. Reusing an ID with
different content returns HTTP 409. A unique-key race also returns HTTP 409;
the operation is never silently applied to another property. The server's
existing GIS change/read permissions and unverified revision history still
apply before accepting a retry.

This is the server-side duplicate-prevention primitive for a future offline
queue. There is no queue, automatic retry, or sync center yet. Native PostGIS
integration is pending because the local runtime lacks GDAL and the test role
cannot create the isolated pytest database. Pure matching tests, Django schema
validation, and the frontend request-contract test are available locally.
