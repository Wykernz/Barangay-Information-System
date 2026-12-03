# Online house-location conflict review

2026-12-04. A property-location save rejected with HTTP 409 keeps the proposed
point visible and reads the current revision through the protected,
housing-unit-filtered current-location API. The panel compares proposed and
database coordinates, source and verification state. It does not silently
replace a draft or choose among multiple current rows. Denied or failed reads
show an unavailable state without sample data.

Save stays disabled after a conflict. Staff explicitly discard the draft and
refresh the property before another correction. The server's expected-revision
check remains authoritative. This is online review, with no offline queue,
automatic merge or synchronization protocol.

Synthetic tests cover filtered reads, duplicate and malformed results,
comparison UI, denied reads and no automatic retry. Native PostGIS concurrency
acceptance and physical-device review remain pending.

2026-12-04 continuation: a 409 during verification also shows the attempted
revision ID and the protected current point/status. Verification stays disabled
until staff explicitly refresh the property. No automatic re-verification occurs.
