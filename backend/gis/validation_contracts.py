"""Pure preparation contracts; no persistence, permissions or spatial computation."""

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from uuid import UUID

from .classification import (
    ALGORITHM_VERSION,
    ClassificationResult,
    Metric,
    SpatialMeasurement,
    classify_location,
    validate_metric,
)


class ApprovalStatus(StrEnum):
    DRAFT = "draft"
    APPROVED = "approved"
    REJECTED = "rejected"


class ActivationIssue(StrEnum):
    MISSING_BOUNDARY = "MISSING_BOUNDARY"
    SCOPE_MISMATCH = "SCOPE_MISMATCH"
    NOT_APPROVED = "NOT_APPROVED"
    INCOMPLETE_APPROVAL = "INCOMPLETE_APPROVAL"


@dataclass(frozen=True)
class BoundaryApproval:
    """Metadata from a trusted repository, never client-supplied approval proof.

    Frozen snapshots do not enforce database immutability or validate geometry.
    """

    version_id: UUID
    scope: str
    status: ApprovalStatus
    evidence_reference: str | None = None
    approved_by_id: int | None = None
    approved_at: datetime | None = None


def activation_issue(boundary: BoundaryApproval | None, *, scope: str) -> ActivationIssue | None:
    """Return an eligibility issue; None still requires server authorization."""
    if not isinstance(scope, str) or not scope.strip():
        raise ValueError("Configured scope is required")
    if boundary is None:
        return ActivationIssue.MISSING_BOUNDARY
    if boundary.scope != scope:
        return ActivationIssue.SCOPE_MISMATCH
    if boundary.status != ApprovalStatus.APPROVED:
        return ActivationIssue.NOT_APPROVED
    if (
        not isinstance(boundary.version_id, UUID)
        or not isinstance(boundary.evidence_reference, str)
        or not boundary.evidence_reference.strip()
        or type(boundary.approved_by_id) is not int
        or boundary.approved_by_id <= 0
        or not isinstance(boundary.approved_at, datetime)
        or boundary.approved_at.utcoffset() is None
    ):
        return ActivationIssue.INCOMPLETE_APPROVAL
    return None


@dataclass(frozen=True)
class ValidationBasis:
    """Immutable comparison snapshot, not a declaration of spatial authority."""

    scope: str
    location_revision_id: UUID
    boundary_version_id: UUID | None
    selection_revision: UUID
    algorithm_version: str
    metric_policy_version: str
    tolerance_policy_version: str
    tolerance_m: Decimal

    def __post_init__(self) -> None:
        for name in (
            "scope",
            "algorithm_version",
            "metric_policy_version",
            "tolerance_policy_version",
        ):
            value = getattr(self, name)
            if not isinstance(value, str) or not value.strip():
                raise ValueError(f"{name} is required")
        for name in ("location_revision_id", "selection_revision"):
            if not isinstance(getattr(self, name), UUID):
                raise ValueError(f"{name} must be a UUID")
        if self.boundary_version_id is not None and not isinstance(self.boundary_version_id, UUID):
            raise ValueError("boundary_version_id must be a UUID or None")
        object.__setattr__(
            self, "tolerance_m", validate_metric(self.tolerance_m, field="tolerance_m")
        )


class StalenessReason(StrEnum):
    SCOPE_CHANGED = "SCOPE_CHANGED"
    LOCATION_REVISION_CHANGED = "LOCATION_REVISION_CHANGED"
    BOUNDARY_VERSION_CHANGED = "BOUNDARY_VERSION_CHANGED"
    SELECTION_REVISION_CHANGED = "SELECTION_REVISION_CHANGED"
    ALGORITHM_CHANGED = "ALGORITHM_CHANGED"
    METRIC_POLICY_CHANGED = "METRIC_POLICY_CHANGED"
    TOLERANCE_POLICY_CHANGED = "TOLERANCE_POLICY_CHANGED"
    TOLERANCE_CHANGED = "TOLERANCE_CHANGED"


def stale_reasons(
    recorded: ValidationBasis, *, current: ValidationBasis
) -> tuple[StalenessReason, ...]:
    """Compare all dependencies; same missing boundary can be current UNKNOWN.

    Selection-token comparison conservatively detects deactivate/reactivate (ABA).
    Neither a current context nor version equality establishes approval/validity.
    Callers must obtain current state under transaction locks in future services.
    """
    fields = (
        ("scope", StalenessReason.SCOPE_CHANGED),
        ("location_revision_id", StalenessReason.LOCATION_REVISION_CHANGED),
        ("boundary_version_id", StalenessReason.BOUNDARY_VERSION_CHANGED),
        ("selection_revision", StalenessReason.SELECTION_REVISION_CHANGED),
        ("algorithm_version", StalenessReason.ALGORITHM_CHANGED),
        ("metric_policy_version", StalenessReason.METRIC_POLICY_CHANGED),
        ("tolerance_policy_version", StalenessReason.TOLERANCE_POLICY_CHANGED),
        ("tolerance_m", StalenessReason.TOLERANCE_CHANGED),
    )
    return tuple(
        reason for field, reason in fields if getattr(recorded, field) != getattr(current, field)
    )


def validate_evidence_consistency(
    *,
    basis: ValidationBasis,
    boundary: BoundaryApproval | None,
    accuracy_m: Metric | None,
    measurement: SpatialMeasurement | None,
    result: ClassificationResult,
) -> None:
    """Reject mismatched evidence by replaying the accepted pure policy.

    Only the implemented algorithm may be replayed. Historical unknown algorithm
    versions require their own reviewer-approved validator, never silent replay
    with the current algorithm. Supplied measurements are not verified here.
    """
    if basis.algorithm_version != ALGORITHM_VERSION:
        raise ValueError("Unsupported evidence algorithm")
    if boundary is not None and boundary.version_id != basis.boundary_version_id:
        raise ValueError("Boundary version does not match evidence basis")
    if boundary is None and basis.boundary_version_id is not None:
        raise ValueError("Boundary metadata is required for the recorded version")
    issue = activation_issue(boundary, scope=basis.scope)
    if issue == ActivationIssue.SCOPE_MISMATCH:
        raise ValueError("Boundary scope does not match evidence basis")
    expected = classify_location(
        boundary_available=boundary is not None,
        boundary_approved=issue is None,
        accuracy_m=accuracy_m,
        measurement=measurement,
        tolerance_m=basis.tolerance_m,
    )
    if result != expected:
        raise ValueError("Classification evidence does not match policy inputs")
