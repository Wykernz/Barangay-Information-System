"""Synthetic metadata contracts; no database authorization or concurrency claims."""

from dataclasses import FrozenInstanceError, replace
from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

import pytest

from gis.classification import (
    ALGORITHM_VERSION,
    Classification,
    Reason,
    SpatialMeasurement,
    classify_location,
)
from gis.validation_contracts import (
    ActivationIssue,
    ApprovalStatus,
    BoundaryApproval,
    StalenessReason,
    ValidationBasis,
    activation_issue,
    stale_reasons,
    validate_evidence_consistency,
)


@pytest.fixture
def boundary():
    return BoundaryApproval(
        version_id=uuid4(),
        scope="synthetic-scope",
        status=ApprovalStatus.APPROVED,
        evidence_reference="Synthetic approval reference",
        approved_by_id=7,
        approved_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
    )


@pytest.fixture
def basis(boundary):
    return ValidationBasis(
        scope=boundary.scope,
        location_revision_id=uuid4(),
        boundary_version_id=boundary.version_id,
        selection_revision=uuid4(),
        algorithm_version=ALGORITHM_VERSION,
        metric_policy_version="synthetic-metric/1",
        tolerance_policy_version="synthetic-tolerance/1",
        tolerance_m=Decimal("0.01"),
    )


def test_approved_metadata_is_eligible_but_does_not_authorize_activation(boundary):
    assert activation_issue(boundary, scope=boundary.scope) is None
    assert activation_issue(None, scope=boundary.scope) == ActivationIssue.MISSING_BOUNDARY
    assert activation_issue(boundary, scope="other") == ActivationIssue.SCOPE_MISMATCH


@pytest.mark.parametrize("status", [ApprovalStatus.DRAFT, ApprovalStatus.REJECTED, "unknown", None])
def test_unapproved_metadata_ineligible(boundary, status):
    assert activation_issue(replace(boundary, status=status), scope=boundary.scope) == (
        ActivationIssue.NOT_APPROVED
    )


@pytest.mark.parametrize(
    "changes",
    [
        {"version_id": "not-a-uuid"},
        {"evidence_reference": None},
        {"evidence_reference": " "},
        {"approved_by_id": None},
        {"approved_by_id": True},
        {"approved_by_id": 0},
        {"approved_at": None},
        {"approved_at": datetime(2026, 1, 1)},
    ],
)
def test_incomplete_approval_cannot_be_eligible(boundary, changes):
    assert activation_issue(replace(boundary, **changes), scope=boundary.scope) == (
        ActivationIssue.INCOMPLETE_APPROVAL
    )


@pytest.mark.parametrize("scope", [None, "", " "])
def test_missing_configured_scope_rejected(scope):
    with pytest.raises(ValueError, match="scope"):
        activation_issue(None, scope=scope)


def test_contract_snapshots_are_frozen_not_database_immutability(boundary, basis):
    with pytest.raises(FrozenInstanceError):
        boundary.version_id = uuid4()
    with pytest.raises(FrozenInstanceError):
        basis.location_revision_id = uuid4()


@pytest.mark.parametrize(
    ("field", "value", "reason"),
    [
        ("scope", "other-scope", StalenessReason.SCOPE_CHANGED),
        ("location_revision_id", uuid4(), StalenessReason.LOCATION_REVISION_CHANGED),
        ("boundary_version_id", uuid4(), StalenessReason.BOUNDARY_VERSION_CHANGED),
        ("boundary_version_id", None, StalenessReason.BOUNDARY_VERSION_CHANGED),
        ("selection_revision", uuid4(), StalenessReason.SELECTION_REVISION_CHANGED),
        ("algorithm_version", "future/2", StalenessReason.ALGORITHM_CHANGED),
        ("metric_policy_version", "metric/2", StalenessReason.METRIC_POLICY_CHANGED),
        ("tolerance_policy_version", "tolerance/2", StalenessReason.TOLERANCE_POLICY_CHANGED),
        ("tolerance_m", Decimal("0.02"), StalenessReason.TOLERANCE_CHANGED),
    ],
)
def test_each_dependency_can_make_evidence_stale(basis, field, value, reason):
    assert stale_reasons(basis, current=replace(basis, **{field: value})) == (reason,)


def test_all_staleness_reasons_are_retained_in_stable_order(basis):
    current = replace(
        basis,
        location_revision_id=uuid4(),
        algorithm_version="future/2",
        metric_policy_version="metric/2",
        tolerance_m=0,
    )
    assert stale_reasons(basis, current=current) == (
        StalenessReason.LOCATION_REVISION_CHANGED,
        StalenessReason.ALGORITHM_CHANGED,
        StalenessReason.METRIC_POLICY_CHANGED,
        StalenessReason.TOLERANCE_CHANGED,
    )
    assert stale_reasons(basis, current=replace(basis, tolerance_m=0.01)) == ()


def test_same_missing_boundary_context_can_be_current_unknown(basis):
    missing = replace(basis, boundary_version_id=None)
    assert stale_reasons(missing, current=missing) == ()
    assert StalenessReason.BOUNDARY_VERSION_CHANGED in stale_reasons(missing, current=basis)


@pytest.mark.parametrize(
    "changes",
    [
        {"scope": ""},
        {"algorithm_version": " "},
        {"metric_policy_version": None},
        {"tolerance_policy_version": ""},
        {"tolerance_m": -1},
        {"tolerance_m": float("nan")},
        {"location_revision_id": None},
        {"selection_revision": "invalid"},
        {"boundary_version_id": "invalid"},
    ],
)
def test_invalid_context_rejected(basis, changes):
    with pytest.raises(ValueError):
        replace(basis, **changes)


def evidence_arguments(basis, boundary, **inputs):
    policy = dict(
        boundary_available=boundary is not None,
        boundary_approved=activation_issue(boundary, scope=basis.scope) is None,
        accuracy_m=2,
        measurement=SpatialMeasurement(True, 10),
        tolerance_m=basis.tolerance_m,
    )
    policy.update(inputs)
    return dict(
        basis=basis,
        boundary=boundary,
        accuracy_m=policy["accuracy_m"],
        measurement=policy["measurement"],
        result=classify_location(**policy),
    )


@pytest.mark.parametrize(
    "inputs",
    [
        {},
        {"measurement": SpatialMeasurement(False, 10)},
        {"measurement": SpatialMeasurement(True, 2)},
        {"accuracy_m": None},
        {"accuracy_m": -1},
        {"measurement": SpatialMeasurement(True, float("nan"))},
    ],
)
def test_consistency_reuses_classifier_for_valid_and_unknown_results(basis, boundary, inputs):
    validate_evidence_consistency(**evidence_arguments(basis, boundary, **inputs))


@pytest.mark.parametrize("change", ["classification", "reason", "algorithm_version", "tolerance_m"])
def test_changed_evidence_result_rejected(basis, boundary, change):
    arguments = evidence_arguments(basis, boundary)
    value = {
        "classification": Classification.OUTSIDE,
        "reason": Reason.EXTERIOR_CLEARANCE,
        "algorithm_version": "future/2",
        "tolerance_m": Decimal("0.02"),
    }[change]
    arguments["result"] = replace(arguments["result"], **{change: value})
    with pytest.raises(ValueError, match="does not match"):
        validate_evidence_consistency(**arguments)


def test_unapproved_and_missing_boundary_only_support_unknown(basis, boundary):
    draft = replace(boundary, status=ApprovalStatus.DRAFT)
    arguments = evidence_arguments(basis, draft)
    assert arguments["result"].reason == Reason.UNAPPROVED_BOUNDARY
    validate_evidence_consistency(**arguments)
    arguments = evidence_arguments(replace(basis, boundary_version_id=None), None)
    assert arguments["result"].reason == Reason.MISSING_BOUNDARY
    validate_evidence_consistency(**arguments)


@pytest.mark.parametrize("change", ["version", "scope", "missing", "algorithm"])
def test_mismatched_or_unsupported_evidence_basis_rejected(basis, boundary, change):
    arguments = evidence_arguments(basis, boundary)
    if change == "version":
        arguments["boundary"] = replace(boundary, version_id=uuid4())
    elif change == "scope":
        arguments["boundary"] = replace(boundary, scope="other")
    elif change == "missing":
        arguments["boundary"] = None
    else:
        arguments["basis"] = replace(basis, algorithm_version="unsupported/2")
    with pytest.raises(ValueError):
        validate_evidence_consistency(**arguments)
