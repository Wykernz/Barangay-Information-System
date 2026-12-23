"""Historical compatibility and guarded reversal in an owned disposable cluster."""


def run_acceptance() -> None:
    from uuid import UUID, uuid4

    from django.db import connection
    from django.db.migrations.executor import MigrationExecutor
    from django.utils import timezone

    run_additive_migration_preserves_existing_password_and_status()
    run_lifecycle_migration_preserves_existing_accounts()
    previous = [("accounts", "0007_account_lifecycle_state")]
    current = [("accounts", "0008_staff_identity_onboarding")]
    executor = MigrationExecutor(connection)
    executor.migrate(previous)
    apps = executor.loader.project_state(
        [node for node in executor.loader.graph.leaf_nodes() if node[0] != "accounts"]
        + previous
    ).apps
    user_model = apps.get_model("accounts", "User")
    state_model = apps.get_model("accounts", "AccountAuthorization")
    mfa_model = apps.get_model("accounts", "AdministratorMFA")
    grant_model = apps.get_model("accounts", "CapabilityGrant")
    records = []
    now = timezone.now()
    for index, (role, active, pending, reason) in enumerate(
        [
            ("barangay_staff", True, False, None),
            ("health_worker", False, True, None),
            ("barangay_admin", False, False, "deactivated"),
            ("barangay_staff", False, False, "review_required"),
            ("system_admin", True, False, None),
            (None, True, False, None),
        ]
    ):
        user = user_model.objects.create(
            username=f"synthetic-migration-b02-{index}",
            password="!synthetic-unusable",
            is_active=active,
            password_changed_at=now if active else None,
        )
        if role:
            state_model.objects.create(
                account_id=user.pk,
                role=role,
                revision=index + 9,
                initial_activation_pending=pending,
                inactive_reason=reason,
                inactive_since=now if reason == "deactivated" else None,
            )
        records.append(user.pk)
    admin_state = state_model.objects.get(account_id=records[4])
    mfa_model.objects.create(
        authorization=admin_state,
        encrypted_secret=b"synthetic-opaque-ciphertext",
        confirmed_at=now,
        last_accepted_step=123456,
    )
    grant_model.objects.create(
        authorization=state_model.objects.get(account_id=records[0]),
        capability="resident.view",
    )
    household_model = apps.get_model("households", "Household")
    household = household_model.objects.create(
        label="Synthetic migration reference", created_by_id=records[0]
    )
    audit_model = apps.get_model("audit", "AuditEvent")
    audit_model.objects.create(
        actor_id=records[0],
        action="synthetic.migration_preservation",
        target_type="accounts.user",
        target_id=UUID(int=records[0]),
        correlation_id=uuid4(),
        metadata={"synthetic": True},
    )
    # This worker never decrypts or prints historical secrets/password fields.
    before_users = list(user_model.objects.order_by("pk").values())
    before_states = list(state_model.objects.order_by("pk").values())
    before_mfa = list(mfa_model.objects.values())
    before_grants = list(grant_model.objects.values())
    before_audit = list(audit_model.objects.values())
    MigrationExecutor(connection).migrate(current)
    apps = MigrationExecutor(connection).loader.project_state(
        current + [
            node
            for node in MigrationExecutor(connection).loader.graph.leaf_nodes()
            if node[0] != "accounts"
        ]
    ).apps
    user_model = apps.get_model("accounts", "User")
    state_model = apps.get_model("accounts", "AccountAuthorization")
    assert list(user_model.objects.order_by("pk").values()) == before_users
    after_states = list(state_model.objects.order_by("pk").values())
    assert all(item.pop("provisioning_origin") == "existing" for item in after_states)
    assert after_states == before_states
    assert (
        list(apps.get_model("accounts", "AdministratorMFA").objects.values())
        == before_mfa
    )
    assert (
        list(apps.get_model("accounts", "CapabilityGrant").objects.values())
        == before_grants
    )
    assert list(apps.get_model("audit", "AuditEvent").objects.values()) == before_audit
    assert (
        apps.get_model("households", "Household")
        .objects.get(pk=household.pk)
        .created_by_id
        == records[0]
    )
    assert not state_model.objects.filter(account_id=records[5]).exists()
    # Clean reversal is allowed before any new workflow use, then forward again.
    MigrationExecutor(connection).migrate(previous)
    MigrationExecutor(connection).migrate(current)
    apps = MigrationExecutor(connection).loader.project_state(
        current + [
            node
            for node in MigrationExecutor(connection).loader.graph.leaf_nodes()
            if node[0] != "accounts"
        ]
    ).apps
    state_model = apps.get_model("accounts", "AccountAuthorization")
    state_model.objects.filter(account_id=records[0]).update(
        provisioning_origin="staff_identity"
    )
    try:
        MigrationExecutor(connection).migrate(previous)
    except RuntimeError as error:
        assert "Staff identities prevent reversal" in str(error)
    else:
        raise AssertionError("Migration reversal unexpectedly succeeded")
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name='accounts_accountauthorization'"
        )
        columns = dict(cursor.fetchall())
        cursor.execute(
            "SELECT conname FROM pg_constraint WHERE conrelid='accounts_accountauthorization'::regclass"
        )
        checks = {row[0] for row in cursor.fetchall()}
    assert columns["role"] == "YES" and "provisioning_origin" in columns
    assert {"account_auth_origin_role", "account_auth_unassigned_not_pending"} <= checks
    assert (
        state_model.objects.get(account_id=records[0]).provisioning_origin
        == "staff_identity"
    )
    assert list(user_model.objects.order_by("pk").values()) == before_users
    print("PASS: staff identity migration preservation and reverse guard.", flush=True)


from accounts.capabilities import Role
from accounts.models import AccountAuthorization, User


def run_additive_migration_preserves_existing_password_and_status():
    from django.db import connection
    from django.db.migrations.executor import MigrationExecutor

    executor = MigrationExecutor(connection)
    executor.migrate([("accounts", "0004_admin_mfa")])
    try:
        old_user = executor.loader.project_state(
            [("accounts", "0004_admin_mfa")]
        ).apps.get_model("accounts", "User")
        from django.contrib.auth.hashers import make_password

        hashed = make_password("Synthetic-Permanent-Passphrase-2026!")
        active = old_user.objects.create(
            username="synthetic-existing-active", password=hashed, is_active=True
        )
        inactive = old_user.objects.create(
            username="synthetic-existing-inactive", password=hashed, is_active=False
        )
        old_state = executor.loader.project_state(
            [("accounts", "0004_admin_mfa")]
        ).apps.get_model("accounts", "AccountAuthorization")
        for user in (active, inactive):
            old_state.objects.create(account_id=user.pk, role=Role.BARANGAY_STAFF)
    finally:
        with connection.cursor() as cursor:
            # Validate pending deferred FK checks before test-only schema DDL.
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
    for pk, expected_active in [(active.pk, True), (inactive.pk, False)]:
        user = User.objects.get(pk=pk)
        assert user.password == hashed and user.is_active is expected_active
        assert not user.password_change_required
        assert user.temporary_password_issued_at is None
        assert user.temporary_password_expires_at is None
        assert user.password_changed_at is None
        assert user.authorization_state.initial_activation_pending is False
        state = user.authorization_state
        assert state.inactive_reason == (None if expected_active else "review_required")
        assert state.inactive_since is None
        assert state.revision == 1
        assert state.role == Role.BARANGAY_STAFF


def run_lifecycle_migration_preserves_existing_accounts():
    from django.contrib.auth.hashers import make_password
    from django.db import connection
    from django.db.migrations.executor import MigrationExecutor

    previous = [("accounts", "0006_initial_activation_pending")]

    executor = MigrationExecutor(connection)
    executor.migrate(previous)

    records = []

    try:
        apps = executor.loader.project_state(previous).apps

        old_user = apps.get_model("accounts", "User")
        old_state = apps.get_model("accounts", "AccountAuthorization")

        scenarios = [
            (
                "active-staff",
                True,
                Role.BARANGAY_STAFF,
                False,
                7,
                None,
            ),
            (
                "inactive-staff",
                False,
                Role.BARANGAY_STAFF,
                False,
                12,
                "review_required",
            ),
            (
                "pending-staff",
                False,
                Role.HEALTH_WORKER,
                True,
                3,
                None,
            ),
            (
                "inactive-admin",
                False,
                Role.SYSTEM_ADMIN,
                False,
                9,
                "review_required",
            ),
            (
                "legacy-active",
                True,
                None,
                False,
                None,
                None,
            ),
            (
                "legacy-inactive",
                False,
                None,
                False,
                None,
                None,
            ),
        ]

        for name, active, role, pending, revision, reason in scenarios:
            password = make_password(
                None if pending else "Synthetic-Migration-Passphrase-2026!"
            )

            user = old_user.objects.create(
                username=f"synthetic-migration-{name}",
                password=password,
                is_active=active,
            )

            if role is not None:
                old_state.objects.create(
                    account_id=user.pk,
                    role=role,
                    revision=revision,
                    initial_activation_pending=pending,
                )

            records.append(
                (
                    user.pk,
                    password,
                    active,
                    role,
                    pending,
                    revision,
                    reason,
                )
            )

    finally:
        with connection.cursor() as cursor:
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")

        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())

    assert len(records) == 6

    for pk, password, active, role, pending, revision, reason in records:
        user = User.objects.get(pk=pk)

        assert user.password == password
        assert user.is_active is active
        assert not user.password_change_required
        assert user.temporary_password_issued_at is None
        assert user.temporary_password_expires_at is None
        assert user.password_changed_at is None

        if role is None:
            assert not AccountAuthorization.objects.filter(account_id=pk).exists()
            continue

        state = AccountAuthorization.objects.get(account_id=pk)

        assert state.role == role
        assert state.revision == revision
        assert state.initial_activation_pending is pending
        assert state.inactive_reason == reason
        assert state.inactive_since is None

        if pending:
            assert not user.has_usable_password()
