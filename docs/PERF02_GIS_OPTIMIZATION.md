# PERF-02 - GIS Optimization

Date: 2026-12-28
Branch: feature/resident-registry-finalization

## Status

Source implementation recorded.
Integration and runtime acceptance remain pending.
Production release is not authorized.

## Implemented changes

- Batched household occupancy and location revision retrieval.
- Reduced redundant GIS collection loading.
- Abort-aware frontend retrieval.
- Property relationship deduplication.
- GIS pagination with a maximum page size of 200.
- Property relationship request concurrency limit of four.
- Detection of multiple current location revisions.
- Conflict-aware household map and directory classification.
- Location verification safeguards under housing-unit locking.
- Invalid coordinate and verification status classification.
- Shared housing-unit conflict propagation.
- Separation of assignment conflicts from unassigned households.
- Location write guards and uncertain-save reconciliation.
- Offline queue protection for known synchronization conflicts.
- Bulk upload exclusion of known conflicted properties.
- Household directory column and formatting corrections.

## API contract notes

The household GIS response includes location_conflict.
When multiple current location revisions are detected,
location is withheld rather than selected arbitrarily.

Occupancy conflicts and location conflicts are distinct states.

The household map and current-location endpoints accept
page_size, bounded to 200. Existing default pagination
behavior is retained.

Frontend location classification distinguishes recorded,
unmapped, rejected, invalid, location-conflict and
assignment-conflict states.

These notes do not replace the generated API schema.

## Data preservation

No database migrations or automatic data repairs were
performed as part of this optimization workstream.

Existing location revision history, offline encryption,
queued commands and synchronization operation IDs are
preserved by design.

Conflicting records require authorized review.

## Outstanding integration work

- Complete mobile field capture interface reconciliation.
- Review Property Explorer mutation recovery.
- Verify location filter TypeScript state compatibility.
- Verify all map marker and selected-record consumers.
- Review stale-record recovery across all mutation paths.
- Reconcile generated API schema documentation.
- Review repeated conflict calculations in queue rows.

## Known limitations

- Household directory filtering remains page-scoped.
- GIS retrieval still downloads complete collections.
- Viewport-based retrieval is not implemented.
- Paginated reads do not guarantee a consistent snapshot.
- Offline clients cannot detect newly created server conflicts
  while disconnected.
- No automatic resolution of conflicting database revisions.
- Request and query reductions have not been benchmarked.

## Deferred acceptance

- Backend regression and concurrency acceptance.
- Frontend TypeScript compilation and production build.
- Browser and physical mobile device acceptance.
- Offline capture and synchronization regression acceptance.
- Authorization and permission regression acceptance.
- Representative workload performance measurements.

## Release decision

Development may continue.
Production release remains on hold.

Source checks and successful patch execution are not
equivalent to functional or runtime acceptance.
