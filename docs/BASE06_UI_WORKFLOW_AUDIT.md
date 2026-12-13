# BASE-06 interface and workflow audit

2026-12-13. Source/action audit against current Ash & Pencil direction and dated
synthetic browser evidence; **no fresh visual, screen-reader or physical-device
acceptance** was performed. `main.tsx` imports neutral ash-pencil.css last; current
StaffNavigation categorizes text links. Existing Residents and GIS/field design
work must be retained. Icons in some action buttons are not by themselves proof
of a design defect; keep visible text, labels and functional controls.

Legend: **Y** = source-backed workflow exists (not automatically accepted live);
**P** = partial/limited/contract issue; **N** = absent; **—** = not applicable or
intentionally excluded. S/F/Pg = search/filter/pagination. “Delete” distinguishes
hard deletion from archive. Export/print are not implied by ordinary viewing.

| Interface | Create / view / edit | Archive / restore / delete | S / F / Pg | Export / print | Remaining UX/workflow acceptance |
|---|---|---|---|---|---|
| Sign-in/session | Y sign-in/out/session; account management separate | — | — | — | Specific 429/Retry-After and session/CSRF error guidance; live secure-cookie workflow. |
| Overview | Y read aggregates; — direct edit | — | — | — | Definitions/date/unknown populations, 75+ pending band; no invented program/domain totals. |
| Residents | Y create/view/edit/photo; verify API exists, canonical UI flow needs acceptance | Y archive/restore; no hard delete | Y/Y/P local table after loading all pages | No approved personal export/print | Preserve compact identity/actions/section navigation and full fields; server-requiredness, lifecycle consistency, duplicate review, server paging, cancellation/error retry and design acceptance. |
| Households | Y persistent create/view/edit and assignment/transfer/end/move | Y active flags/UI; P server lifecycle semantics; no hard-delete endpoint | Y/Y/P all-page adapters | — | Distinguish household/family/property; resolve head workflow; preserve stored water/sanitation codes; server history/archival behavior on reload. |
| Families | Y create/view/rename/reassign | Y archive/restore; no delete | Y/Y/P fully loaded family/relationship arrays | — | More compact consistent form/table/detail states and server paging; clear dated reassignment/member unavailable states; no inferred kinship. |
| Housing directory/detail | Y create/view/edit; linked property/history/occupancy | Y guarded archive/restore; P delete limited to unused records | Y/Y/Y server page | — | Preserve lifecycle confirmations and server errors; policy/permission/race acceptance and metadata conflict limitations; building-use field is still missing in persistence. |
| KP forms | Y view supplied packet; no authoring/issuance | — | Y/—/— | Y PDF download/print | Test every advertised PDF, original layout and Form 9 two-page behavior on desktop/mobile; preserve fallback when embedded viewer unavailable. |
| Property map | Y select/read/capture/correct/verify; separate geographic status | Housing lifecycle is separate | Y/Y/P property dataset loads all pages | No separately approved map export | Preserve map-first/list/detail/loaded-vs-server coverage, provenance and explicit review; permission-denied/UNKNOWN not capture failure; scale and physical touch acceptance. |
| Household map | Y linked-house/property read and authorized location bridge | — | Y/Y/P callers can drain server pages | — | Explicit ambiguous/missing occupancy and duplicate location handling; accurate map-link scope; no inferred purok/head/physical vacancy. |
| Field preparation | Y scoped online preparation/read-only offline copy | Explicit lock/removal; no server deletion | P approved reference/list scope | No general personal export | Copy/loading/error/expiry/ownership and unsent-loss warning acceptance; no offline photos/health/cases or expanded identification fields. |
| Mobile /field/map | Y GPS/manual draft/review and explicit queue | Lock/discard draft; no property lifecycle mutation | P approved selection scope | — | Native-device GPS/permission/accuracy, tabs/safe areas/touch, pending-local versus confirmed-server labels. |
| Location sync | Y unlock/review/select/manual upload/409 comparison | Y explicit conflict discard/lock; no silent deletion | P queue selection; no registry paging | — | Specific Retry-After wait; archive/restore/not-found outcomes; lock/late responses, same UUID, multi-device/reconnect and interrupted upload recovery. |
| Health | P access status only; backend assessment create/list/retrieve exists | No update/delete by design | N operational lookup/list UI | — | Implement only approved minimal lookup and dated-note capture, with explicit health access and understandable loading/empty/error states. |
| Social assistance | N authoritative registry; setup screen only | — | — | — | Honest placeholder is preferable to fabricated beneficiaries; source/program workflow approval required before UX implementation. |
| Reports | Y aggregate read and refresh | — | No report catalogue/filter history yet | P aggregate CSV; no approved detailed export | Dedicated authorization/audit, approved metric/disclosure scope, stale/error/unknown labels; no fake 4Ps counts. |
| Activity log | Y protected read; no editing | No mutations | Y/Y/Y server page | No export | Preserve filter validation, retries/cancellation, hidden stale feed and permission-safe record links; include approved security events without sensitive payloads. |
| Staff administration | P hidden-password CLI provisioning/roles; no GUI | P inactive flag, no completed operator deactivation UI/procedure | No GUI | — | Decide minimal authorized account lifecycle before adding screens; do not expose privilege flags through generic demo RecordPage. |
| Settings | Y informational guidance/links; N persisted editing | — | — | — | Clarify purpose through content; do not mislabel it as a fully configurable administration module or silently add secret/config controls. |
| Field planner/surveys | Y versioned definitions/preview separate from operational capture; survey route deferred | Definitions have version/status rules | Existing planner search/version controls | Not certificate issuance | Distinguish activation from approval; real dated survey capture and reviewer workflow are absent. |
| Appointments / cases | N operational routes/domain workflows | N | N | KP blanks do not count | Resolve capacity/legal/access/attachment contracts, then separately authorize vertical slices; do not expose demo CRUD as real service. |
| Import/reconciliation | N general workflow; narrow CLI tools exist | N | N | P narrow tools/aggregate CSV | Source validation/reviewer/provenance/transactional promotion UI and protected reports need approval and implementation. |

Remaining cross-cutting work is B06-UI-01, B06-QA-03 and relevant functional tasks:
consistent spacing/typography/error actions; retained clear text controls; keyboard
focus/dialog/error/status announcements; zoom/reflow/contrast; touch targets and
safe-area behavior; full create/view/edit/archive/restore/search/filter/page/export/
print acceptance where applicable. Do not remove functionality to make layouts
look simpler, turn archive into hard deletion, or add unavailable modules merely
to make navigation appear complete.

Unreachable/stale ModuleReadiness descriptions for Families/Forms and conceptual
demo/catalog scaffolds should be treated as documentation/maintenance debt, not
evidence that routed persistent families or KP PDFs are missing. Physical design
acceptance and REG-02A.3 user design approval remain separate from passing tests.
