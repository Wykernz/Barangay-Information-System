# Online house-location conflict review

2026-12-05 queued-location continuation: the dedicated `/field/sync` screen
also reviews encrypted offline commands after reconnection. A 409 leaves the
original operation UUID and expected revision queued, reads the protected
current revision for coordinate/status comparison, and stops an ordered batch.
Staff explicitly retry the same command or discard its local point and return
to GIS for a new capture. A denied or failed current read is shown as
unavailable; no automatic rebase or silent overwrite occurs.

2026-12-04. A property-location save rejected with HTTP 409 keeps the proposed
point visible and reads the current revision through the protected,
housing-unit-filtered current-location API. The panel compares proposed and
database coordinates, source and verification state. It does not silently
replace a draft or choose among multiple current rows. Denied or failed reads
show an unavailable state without sample data.

Save stays disabled after a conflict. Staff explicitly discard the draft and
refresh the property before another correction. The server's expected-revision
check remains authoritative. This describes the original online review flow;
the queued-location continuation above adds manual synchronization without an
automatic merge.

Synthetic tests cover filtered reads, duplicate and malformed results,
comparison UI, denied reads and no automatic retry. Native PostGIS concurrency
acceptance and physical-device review remain pending.

2026-12-04 continuation: a 409 during verification also shows the attempted
revision ID and the protected current point/status. Verification stays disabled
until staff explicitly refresh the property. No automatic re-verification occurs.
