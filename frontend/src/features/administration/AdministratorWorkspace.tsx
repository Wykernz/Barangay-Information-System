import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api";
import axios from "axios";
import "./administration.css";

type Role =
  "system_admin" | "barangay_admin" | "barangay_staff" | "health_worker";

type Account = {
  id: number;
  username: string;
  display_name: string;
  role: Role | null;
  is_active: boolean;
  managed: boolean;
  protected: boolean;
  initial_activation_pending?: boolean;
  inactive_reason?: "deactivated" | "role_changed" | "review_required" | null;
  reactivation_eligible?: boolean;
  authorization_revision?: string;
  lifecycle_status?: string;
  initial_role_assignment_eligible?: boolean;
  temporary_password_eligible?: boolean;
  administrator_onboarding_status?: string | null;
  administrator_credential_eligible?: boolean;
};

type Directory = {
  count: number;
  next: string | null;
  previous: string | null;
  results: Account[];
};

type Overview = {
  total_accounts: number;
  active_accounts: number;
  inactive_accounts: number;
  managed_accounts: number;
  system_administrators: number;
};

const roles: Record<Role, string> = {
  system_admin: "System Administrator",
  barangay_admin: "Barangay Administrator",
  barangay_staff: "Barangay Staff",
  health_worker: "Health Worker",
};

const assignableRoles = [
  "barangay_admin",
  "barangay_staff",
  "health_worker",
] as const;

const statusLabels: Record<string, string> = {
  unassigned: "Role not assigned",
  initial_credentials_pending: "Awaiting initial password",
  recovery_pending: "Recovery pending",
  password_change_required: "Password change required",
  temporary_expired: "Temporary password expired",
  active: "Active",
  deactivated: "Deactivated",
  role_changed: "Reactivation review required",
  review_required: "Account review required",
  legacy: "Legacy account",
  system_administrator: "Protected administrator",
};

const administratorStatuses: Record<string, string> = {
  ...statusLabels,
  mfa_enrollment_pending: "Awaiting MFA enrollment",
  credentials_pending: "Ready for initial password",
};

const sections = [
  "Overview",
  "Staff accounts",
  "Roles & permissions",
  "System administrators",
  "Account recovery",
  "Active sessions",
  "Security events",
  "Audit trail",
  "System settings",
] as const;

type Section = (typeof sections)[number];

export default function AdministratorWorkspace({
  username,
  displayName,
  logout,
  logoutError,
}: {
  username: string;
  displayName: string;
  logout: () => void;
  logoutError?: string;
}) {
  const client = useQueryClient();
  const [section, setSection] = useState<Section>("Overview");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [assigning, setAssigning] = useState<Account | null>(null);
  const [selectedRole, setSelectedRole] = useState("");
  const [confirmedRole, setConfirmedRole] = useState(false);
  const roleButton = useRef<HTMLButtonElement | null>(null);
  const [createdUsername, setCreatedUsername] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [creatingAdministrator, setCreatingAdministrator] = useState(false);
  const [issuingAdministrator, setIssuingAdministrator] =
    useState<Account | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [credential, setCredential] = useState<{
    password: string;
    expires: number;
  } | null>(null);
  const pending = useRef<AbortController | null>(null);
  const [reactivating, setReactivating] = useState<Account | null>(null);
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [reviewed, setReviewed] = useState(false);

  function resetReactivation() {
    setReactivating(null);
    setReason("");
    setCode("");
    setReviewed(false);
    setAssigning(null);
    setSelectedRole("");
    setConfirmedRole(false);
  }

  useEffect(() => {
    return () => pending.current?.abort();
  }, []);

  const clearCredentialContext = useCallback(() => {
    pending.current?.abort();
    setCreatingAdministrator(false);
    setIssuingAdministrator(null);
    setCredential(null);
    setReactivating(null);
    setReason("");
    setCode("");
    setReviewed(false);
    setAssigning(null);
    setSelectedRole("");
    setConfirmedRole(false);
  }, []);

  function navigateSection(nextSection: Section) {
    clearCredentialContext();
    if (
      nextSection === "System administrators" ||
      section === "System administrators"
    ) {
      setSearch("");
      setPage(1);
      setRoleFilter("");
      setStatusFilter("");
    }
    setSection(nextSection);
    setCreating(false);
    setMessage("");
    setError("");
  }

  useEffect(() => {
    const hidden = () => {
      if (document.hidden) clearCredentialContext();
    };
    window.addEventListener("offline", clearCredentialContext);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("offline", clearCredentialContext);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [clearCredentialContext]);

  useEffect(() => {
    if (!credential) return;
    const timer = window.setTimeout(() => setCredential(null), 60000);
    return () => window.clearTimeout(timer);
  }, [credential]);

  function revalidateAccess() {
    void client.invalidateQueries({
      queryKey: ["administrator-mfa", username],
    });
  }

  const overview = useQuery({
    queryKey: ["administration", username, "overview"],
    queryFn: async ({ signal }) =>
      (await api.get<Overview>("administration/overview/", { signal })).data,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });

  const effectiveRole =
    section === "System administrators" ? "system_admin" : roleFilter;
  const directory = useQuery({
    queryKey: [
      "administration",
      username,
      "accounts",
      search,
      page,
      effectiveRole,
      statusFilter,
    ],
    queryFn: async ({ signal }) =>
      (
        await api.get<Directory>("administration/accounts/", {
          signal,
          params: { search, page, role: effectiveRole, status: statusFilter },
        })
      ).data,
    enabled: overview.isSuccess && !overview.isError,
    retry: false,
    gcTime: 0,
  });

  useEffect(() => {
    if (overview.isError || directory.isError) {
      void client.invalidateQueries({
        queryKey: ["administrator-mfa", username],
      });
    }
  }, [overview.isError, directory.isError, client, username]);

  async function mutate(
    endpoint: string,
    payload: Record<string, string | boolean>,
    success: string,
    disclose = false,
  ) {
    if (busy || pending.current || !navigator.onLine || document.hidden)
      return false;

    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    setMessage("");
    setCredential(null);

    try {
      await api.get("auth/csrf/", {
        signal: controller.signal,
      });
      controller.signal.throwIfAborted();

      const result = await api.post(endpoint, payload, {
        signal: controller.signal,
      });
      controller.signal.throwIfAborted();
      await client.invalidateQueries({
        queryKey: ["administration", username],
      });
      controller.signal.throwIfAborted();
      if (disclose) {
        if (
          typeof result.data?.temporary_password !== "string" ||
          !result.data.temporary_password ||
          typeof result.data?.expires_in_seconds !== "number" ||
          !Number.isSafeInteger(result.data.expires_in_seconds) ||
          result.data.expires_in_seconds <= 0
        ) {
          setError(
            "The credential response could not be verified. The password may already have been issued. Refresh and review the account before taking further action.",
          );
          return false;
        }
        setCredential({
          password: result.data.temporary_password,
          expires: result.data.expires_in_seconds,
        });
      }
      setMessage(success);
      return true;
    } catch (failure) {
      if (controller.signal.aborted) return false;

      if (axios.isAxiosError(failure) && failure.response?.status === 409) {
        setAssigning(null);
        setSelectedRole("");
        setConfirmedRole(false);
        await client.invalidateQueries({
          queryKey: ["administration", username, "accounts"],
        });
        if (controller.signal.aborted) return false;
        setError(
          endpoint.endsWith("/administrator-credentials/")
            ? "Administrator state changed. Review the refreshed account before issuing credentials."
            : "Account setup changed. Review the refreshed account and select its role again.",
        );
        return false;
      }

      revalidateAccess();
      setError(
        "The operation could not be completed. Refresh and verify account access.",
      );
      return false;
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
      if (controller.signal.aborted && navigator.onLine) {
        void client.invalidateQueries({
          queryKey: ["administration", username],
        });
      }
    }
  }

  async function submitReactivation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (
      !reactivating ||
      reactivating.reactivation_eligible !== true ||
      busy ||
      pending.current ||
      !navigator.onLine ||
      document.hidden ||
      reason.trim().length < 10 ||
      reason.trim().length > 500 ||
      Array.from(reason.trim()).some((character) => {
        const value = character.charCodeAt(0);
        return value < 32 || value === 127;
      }) ||
      !/^[0-9]{6}$/.test(code) ||
      !reviewed
    )
      return;

    const account = reactivating;
    const submittedCode = code;
    setCode("");

    const success = await mutate(
      `administration/accounts/${account.id}/reactivate/`,
      {
        reason: reason.trim(),
        code: submittedCode,
        review_confirmed: true,
      },
      `Account reactivated: ${account.username}.`,
      true,
    );

    if (success) resetReactivation();
  }

  function canIssueAdministrator(account: Account) {
    const revision = account.authorization_revision;

    return (
      account.role === "system_admin" &&
      account.managed === true &&
      account.protected === false &&
      account.username !== username &&
      account.administrator_credential_eligible === true &&
      (account.administrator_onboarding_status === "credentials_pending" ||
        account.administrator_onboarding_status === "temporary_expired") &&
      typeof revision === "string" &&
      /^[1-9][0-9]{0,18}$/.test(revision) &&
      (revision.length < 19 || revision <= "9223372036854775807")
    );
  }

  async function submitAdministratorCredentials(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    const account = issuingAdministrator;

    if (
      section !== "System administrators" ||
      !account ||
      !canIssueAdministrator(account) ||
      !account.authorization_revision ||
      busy ||
      pending.current ||
      directory.isFetching ||
      directory.isError ||
      !navigator.onLine ||
      document.hidden ||
      !reviewed ||
      reason.trim().length < 10 ||
      reason.trim().length > 500 ||
      Array.from(reason.trim()).some((character) => {
        const value = character.charCodeAt(0);
        return value < 32 || value === 127;
      }) ||
      !/^[0-9]{6}$/.test(code)
    )
      return;

    const current = directory.data?.results.find(
      (item) => item.id === account.id,
    );

    if (
      !current ||
      !canIssueAdministrator(current) ||
      current.authorization_revision !== account.authorization_revision ||
      current.administrator_onboarding_status !==
        account.administrator_onboarding_status
    ) {
      clearCredentialContext();
      setError(
        "Administrator state changed. Refresh and review the account again.",
      );
      return;
    }

    const payload = {
      reason: reason.trim(),
      code,
      expected_revision: account.authorization_revision,
    };

    setIssuingAdministrator(null);
    setReason("");
    setCode("");
    setReviewed(false);

    await mutate(
      `administration/accounts/${account.id}/administrator-credentials/`,
      payload,
      `Temporary password issued for ${account.username}. MFA and password replacement are required before administration access.`,
      true,
    );
  }

  async function createAdministrator(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (
      section !== "System administrators" ||
      !creatingAdministrator ||
      busy ||
      pending.current ||
      !navigator.onLine ||
      document.hidden ||
      reason.trim().length < 10 ||
      reason.trim().length > 500 ||
      Array.from(reason.trim()).some((character) => {
        const value = character.charCodeAt(0);
        return value < 32 || value === 127;
      }) ||
      !/^[0-9]{6}$/.test(code)
    )
      return;

    const data = new FormData(event.currentTarget);
    const submittedCode = code;
    const justification = reason.trim();

    setCode("");
    setReason("");
    setCreatingAdministrator(false);

    await mutate(
      "administration/accounts/administrator-identity/",
      {
        username: String(data.get("username")),
        display_name: String(data.get("display_name")),
        reason: justification,
        code: submittedCode,
      },
      "Administrator identity created. Trusted-operator MFA enrollment is required before issuing credentials. Active filters may hide the new identity.",
    );
  }

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const success = await mutate(
      "administration/accounts/",
      {
        username: String(data.get("username")),
        display_name: String(data.get("display_name")),
      },
      "Staff identity created. Assign a role before issuing an initial password. Active filters may hide the new identity.",
    );
    if (success) {
      setCreating(false);
      setCreatedUsername(String(data.get("username")).trim());
    }
  }

  useEffect(() => {
    if (!createdUsername || !directory.data) return;
    const action = document.getElementById(`assign-role-${createdUsername}`);
    if (action) action.focus();
    setCreatedUsername(null);
  }, [createdUsername, directory.data]);

  async function submitRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !assigning ||
      !selectedRole ||
      !confirmedRole ||
      !assigning.authorization_revision
    )
      return;
    const initial = assigning.role === null;
    const success = await mutate(
      `administration/accounts/${assigning.id}/${initial ? "initial-role" : "role"}/`,
      {
        role: selectedRole,
        expected_revision: assigning.authorization_revision,
      },
      initial
        ? "Role assigned. Separately issue the initial temporary password in Account recovery."
        : "Role updated. Reactivation review is required.",
    );
    if (success) {
      setAssigning(null);
      setSelectedRole("");
      setConfirmedRole(false);
      roleButton.current?.focus();
    }
  }

  function accountAction(
    account: Account,
    action: "deactivate" | "revoke-sessions",
  ) {
    const description =
      action === "deactivate" ? "Deactivate" : "Revoke sessions for";

    if (!window.confirm(`${description} ${account.username}?`)) return;

    void mutate(
      `administration/accounts/${account.id}/${action}/`,
      {},
      `${description}: operation completed.`,
    );
  }

  const canManage = overview.isSuccess && !overview.isError;

  return (
    <div className="bims-admin">
      <header className="bims-admin-header">
        <div>
          <strong>BIMS</strong>
          <span> / System administration</span>
        </div>
        <div className="bims-admin-identity">
          <span>{displayName}</span>
          <button
            onClick={() => {
              clearCredentialContext();
              logout();
            }}
          >
            Sign out
          </button>
        </div>
      </header>

      <div className="bims-admin-layout">
        <nav className="bims-admin-nav" aria-label="Administration">
          <p>ADMINISTRATION</p>
          {sections.map((item) => (
            <button
              key={item}
              aria-current={section === item ? "page" : undefined}
              onClick={() => navigateSection(item)}
            >
              {item}
            </button>
          ))}
        </nav>

        <main className="bims-admin-content">
          <h1>{section}</h1>
          <p className="bims-admin-muted">
            System access, staff accounts and security.
          </p>

          {logoutError && <p role="alert">{logoutError}</p>}
          {error && <p role="alert">{error}</p>}
          {message && <p role="status">{message}</p>}
          {assigning && (
            <section
              className="bims-admin-panel"
              aria-labelledby="role-assignment-title"
            >
              <h2 id="role-assignment-title">
                {assigning.role === null
                  ? "Assign initial role"
                  : "Change role"}
              </h2>
              <p>
                {assigning.display_name} ({assigning.username})
              </p>
              <p>
                {assigning.role === null
                  ? "This assigns a role only. No password is issued."
                  : "Changing role disables access and requires reviewed reactivation."}
              </p>
              <form className="bims-admin-form" onSubmit={submitRole}>
                <label>
                  Operational role
                  <select
                    required
                    autoFocus
                    value={selectedRole}
                    disabled={busy}
                    onChange={(event) => {
                      setSelectedRole(event.target.value);
                      setConfirmedRole(false);
                    }}
                  >
                    <option value="">Select a role</option>
                    {assignableRoles.map((role) => (
                      <option key={role} value={role}>
                        {roles[role]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="bims-review-confirmation">
                  <input
                    type="checkbox"
                    checked={confirmedRole}
                    disabled={busy}
                    onChange={(event) => setConfirmedRole(event.target.checked)}
                  />
                  I have reviewed this account and selected role.
                </label>
                <div className="bims-admin-actions">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setAssigning(null);
                      roleButton.current?.focus();
                    }}
                  >
                    Cancel role assignment
                  </button>
                  <button
                    type="submit"
                    disabled={busy || !selectedRole || !confirmedRole}
                  >
                    {busy ? "Saving role..." : "Confirm role assignment"}
                  </button>
                </div>
              </form>
            </section>
          )}
          {reactivating && section === "Account recovery" && (
            <section
              className="bims-admin-panel bims-reactivation"
              aria-labelledby="reactivation-heading"
            >
              <h2 id="reactivation-heading">Review account reactivation</h2>
              <strong>{reactivating.display_name}</strong>
              <p>{reactivating.username}</p>
              <p>
                Existing credentials and sessions will be invalidated.
                Exceptional permissions will be removed. The account identity
                and role will be preserved.
              </p>
              <form className="bims-admin-form" onSubmit={submitReactivation}>
                <label>
                  Reason for reactivation
                  <textarea
                    required
                    minLength={10}
                    maxLength={500}
                    rows={4}
                    value={reason}
                    disabled={busy}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </label>
                <label className="bims-review-confirmation">
                  <input
                    type="checkbox"
                    checked={reviewed}
                    disabled={busy}
                    onChange={(event) => setReviewed(event.target.checked)}
                  />
                  I have verified the account holder's identity and eligibility
                  to return to duty.
                </label>
                <label>
                  Authenticator code
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                    disabled={busy}
                    value={code}
                    onChange={(event) =>
                      setCode(
                        event.target.value.replace(/[^0-9]/g, "").slice(0, 6),
                      )
                    }
                  />
                </label>
                <small>
                  Use a fresh authenticator code. A new temporary password will
                  be issued and must be changed before workspace access.
                </small>
                <div className="bims-admin-actions">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={resetReactivation}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="bims-admin-primary"
                    disabled={
                      busy ||
                      !reviewed ||
                      reason.trim().length < 10 ||
                      code.length !== 6
                    }
                  >
                    {busy ? "Reactivating..." : "Confirm reactivation"}
                  </button>
                </div>
              </form>
            </section>
          )}
          {credential && (
            <section
              className="bims-admin-panel"
              aria-label="One-time temporary password"
            >
              <h2>Temporary password</h2>
              <p>
                Hand directly and privately to the verified account holder. This
                display clears after one minute or when you leave this screen.
                Credential validity: {credential.expires / 3600} hours. The
                account holder must change it before workspace access.
              </p>
              <p>
                <code>{credential.password}</code>
              </p>
              <button onClick={() => setCredential(null)}>
                Dismiss credential
              </button>
            </section>
          )}

          {overview.isPending && (
            <p role="status">Checking administrator access...</p>
          )}

          {overview.isError && (
            <section className="bims-admin-panel">
              <h2>Administrator access unavailable</h2>
              <p>
                Administration requires an enabled service and a verified
                administrator session.
              </p>
              <button onClick={() => void overview.refetch()}>
                Check access again
              </button>
            </section>
          )}

          {canManage && section === "Overview" && (
            <>
              <div className="bims-admin-stats">
                {[
                  ["Total accounts", overview.data.total_accounts],
                  ["Active accounts", overview.data.active_accounts],
                  ["Inactive accounts", overview.data.inactive_accounts],
                  ["Administrators", overview.data.system_administrators],
                ].map(([label, value]) => (
                  <section className="bims-admin-panel" key={label}>
                    <span>{label}</span>
                    <strong className="bims-admin-number">{value}</strong>
                  </section>
                ))}
              </div>
              <section className="bims-admin-panel">
                <h2>Account management</h2>
                <p>
                  {overview.data.managed_accounts} accounts have explicit
                  authorization records.
                </p>
                <button onClick={() => navigateSection("Staff accounts")}>
                  Open staff directory
                </button>
              </section>
            </>
          )}

          {canManage &&
            (section === "Staff accounts" ||
              section === "System administrators" ||
              section === "Active sessions" ||
              section === "Account recovery") && (
              <section className="bims-admin-panel">
                <div className="bims-admin-toolbar">
                  <input
                    aria-label="Search usernames"
                    placeholder="Search usernames"
                    value={search}
                    maxLength={150}
                    onChange={(event) => {
                      clearCredentialContext();
                      setSearch(event.target.value);
                      setPage(1);
                    }}
                  />
                  {section !== "System administrators" && (
                    <>
                      <select
                        aria-label="Filter by role"
                        value={roleFilter}
                        onChange={(event) => {
                          clearCredentialContext();
                          setRoleFilter(event.target.value);
                          setPage(1);
                        }}
                      >
                        <option value="">All roles</option>
                        <option value="unassigned">Role not assigned</option>
                        {Object.entries(roles).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Filter by status"
                        value={statusFilter}
                        onChange={(event) => {
                          clearCredentialContext();
                          setStatusFilter(event.target.value);
                          setPage(1);
                        }}
                      >
                        <option value="">All statuses</option>
                        {[
                          "unassigned",
                          "initial_credentials_pending",
                          "recovery_pending",
                          "password_change_required",
                          "temporary_expired",
                          "active",
                          "deactivated",
                          "role_changed",
                          "review_required",
                          "legacy",
                          "system_administrator",
                        ].map((value) => (
                          <option key={value} value={value}>
                            {statusLabels[value]}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                  {section === "System administrators" && (
                    <button
                      type="button"
                      className="bims-admin-primary"
                      disabled={busy}
                      onClick={() => {
                        const opening = !creatingAdministrator;
                        clearCredentialContext();
                        setCreating(false);
                        setMessage("");
                        setError("");
                        setCreatingAdministrator(opening);
                      }}
                    >
                      {creatingAdministrator ? "Cancel" : "Add administrator"}
                    </button>
                  )}
                  {section === "Staff accounts" && (
                    <button
                      className="bims-admin-primary"
                      onClick={() => setCreating(!creating)}
                    >
                      {creating ? "Cancel" : "Add staff"}
                    </button>
                  )}
                </div>

                {section === "System administrators" && (
                  <div className="bims-admin-panel">
                    <h2>Administrator onboarding</h2>
                    <p>
                      Create an identity, complete trusted-operator MFA
                      enrollment, then issue its initial temporary password.
                    </p>
                    <details>
                      <summary>
                        Trusted-operator enrollment instructions
                      </summary>
                      <p>
                        An authorized deployment operator must verify the
                        account holder and use a private interactive terminal
                        connected to the intended BIMS environment.
                      </p>
                      <p>From the configured backend environment, run:</p>
                      <p>
                        <code>python manage.py enroll_admin_mfa USERNAME</code>
                      </p>
                      <p>
                        Replace USERNAME with the reviewed account username.
                        Complete authenticator setup and confirmation privately.
                        Never share the enrollment secret or confirmation code
                        through chat, email, screenshots, or audit notes.
                      </p>
                      <p>
                        After successful enrollment, refresh onboarding status.
                        Credential issuance requires a fresh code from your own
                        administrator authenticator.
                      </p>
                    </details>
                    <button
                      type="button"
                      disabled={busy || directory.isFetching}
                      onClick={() => {
                        clearCredentialContext();
                        void directory.refetch();
                      }}
                    >
                      Refresh onboarding status
                    </button>
                  </div>
                )}

                {section === "System administrators" &&
                  issuingAdministrator && (
                    <form
                      className="bims-admin-form bims-reactivation"
                      onSubmit={submitAdministratorCredentials}
                      autoComplete="off"
                    >
                      <h2>
                        {issuingAdministrator.administrator_onboarding_status ===
                        "temporary_expired"
                          ? "Reissue temporary password"
                          : "Issue initial password"}
                      </h2>
                      <p>
                        Administrator:{" "}
                        <strong>{issuingAdministrator.display_name}</strong> (
                        {issuingAdministrator.username})
                      </p>
                      <p>
                        Existing authenticator enrollment is preserved. The
                        temporary password is disclosed once and must be
                        replaced by the account holder after signing in and
                        verifying MFA.
                      </p>
                      <label>
                        Issuance justification
                        <textarea
                          value={reason}
                          onChange={(event) => setReason(event.target.value)}
                          minLength={10}
                          maxLength={500}
                          rows={3}
                          required
                          disabled={busy}
                        />
                      </label>
                      <label>
                        Your authenticator code
                        <input
                          type="password"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          pattern="[0-9]{6}"
                          maxLength={6}
                          value={code}
                          onChange={(event) =>
                            setCode(
                              event.target.value
                                .replace(/[^0-9]/g, "")
                                .slice(0, 6),
                            )
                          }
                          required
                          disabled={busy}
                        />
                      </label>
                      <label className="bims-review-confirmation">
                        <input
                          type="checkbox"
                          checked={reviewed}
                          onChange={(event) =>
                            setReviewed(event.target.checked)
                          }
                          required
                          disabled={busy}
                        />
                        I reviewed this administrator identity and its
                        credential eligibility.
                      </label>
                      <div className="bims-admin-actions">
                        <button
                          type="button"
                          onClick={clearCredentialContext}
                          disabled={busy}
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="bims-admin-primary"
                          disabled={
                            busy ||
                            directory.isFetching ||
                            directory.isError ||
                            !reviewed ||
                            reason.trim().length < 10 ||
                            code.length !== 6
                          }
                        >
                          Confirm password issuance
                        </button>
                      </div>
                    </form>
                  )}

                {section === "System administrators" &&
                  creatingAdministrator && (
                    <form
                      className="bims-admin-form bims-reactivation"
                      onSubmit={createAdministrator}
                      autoComplete="off"
                    >
                      <h2>New administrator identity</h2>
                      <p>
                        Create a privileged identity without issuing a password.
                        Trusted-operator MFA enrollment must be completed first.
                      </p>
                      <label>
                        Username
                        <input
                          name="username"
                          required
                          maxLength={150}
                          disabled={busy}
                        />
                      </label>
                      <label>
                        Display name
                        <input
                          name="display_name"
                          required
                          maxLength={150}
                          disabled={busy}
                        />
                      </label>
                      <label>
                        Provisioning justification
                        <textarea
                          value={reason}
                          onChange={(event) => setReason(event.target.value)}
                          minLength={10}
                          maxLength={500}
                          rows={3}
                          required
                          disabled={busy}
                        />
                      </label>
                      <label>
                        Your authenticator code
                        <input
                          type="password"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          pattern="[0-9]{6}"
                          maxLength={6}
                          value={code}
                          onChange={(event) =>
                            setCode(
                              event.target.value
                                .replace(/[^0-9]/g, "")
                                .slice(0, 6),
                            )
                          }
                          required
                          disabled={busy}
                        />
                      </label>
                      <button
                        type="submit"
                        className="bims-admin-primary"
                        disabled={
                          busy || reason.trim().length < 10 || code.length !== 6
                        }
                      >
                        Create administrator
                      </button>
                    </form>
                  )}

                {creating && (
                  <form className="bims-admin-form" onSubmit={createAccount}>
                    <h2>New staff identity</h2>
                    <label>
                      Username
                      <input name="username" required maxLength={150} />
                    </label>
                    <label>
                      Display name
                      <input name="display_name" required maxLength={150} />
                    </label>
                    <button className="bims-admin-primary" disabled={busy}>
                      Create staff identity
                    </button>
                  </form>
                )}

                {section === "Active sessions" && (
                  <p>
                    Revoke all previously bound sessions for an account.
                    Individual device sessions are not yet available.
                  </p>
                )}

                {directory.isPending && <p>Loading accounts...</p>}
                {directory.isError && (
                  <p role="alert">
                    {section === "System administrators"
                      ? "Unable to load the administrator directory."
                      : "Unable to load the staff directory."}
                  </p>
                )}

                {directory.isSuccess && !directory.isError && (
                  <>
                    {directory.data.count === 0 && (
                      <p role="status">No accounts match these filters.</p>
                    )}
                    <div className="bims-admin-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>
                              {section === "System administrators"
                                ? "Administrator"
                                : "Staff member"}
                            </th>
                            <th>Role</th>
                            <th>Status</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {directory.data.results.map((account) => {
                            const locked =
                              account.protected ||
                              account.username === username ||
                              account.role === "system_admin";

                            return (
                              <tr key={account.id}>
                                <td>
                                  <strong>{account.display_name}</strong>
                                  <small>{account.username}</small>
                                </td>
                                <td>
                                  {account.role
                                    ? roles[account.role]
                                    : account.managed
                                      ? "Role not assigned"
                                      : "Legacy account"}{" "}
                                </td>
                                <td>
                                  {section === "System administrators"
                                    ? (administratorStatuses[
                                        account.administrator_onboarding_status ??
                                          ""
                                      ] ?? "Account review required")
                                    : account.lifecycle_status
                                      ? (statusLabels[
                                          account.lifecycle_status
                                        ] ?? "Account review required")
                                      : account.is_active
                                        ? "Active"
                                        : account.initial_activation_pending
                                          ? "Activation pending"
                                          : account.inactive_reason ===
                                              "deactivated"
                                            ? "Deactivated"
                                            : account.inactive_reason ===
                                                "role_changed"
                                              ? "Role changed — review required"
                                              : "Inactive: activation review required"}
                                </td>
                                <td>
                                  {section === "System administrators" ? (
                                    account.username === username ? (
                                      <span>Current account</span>
                                    ) : account.protected ? (
                                      <span>Protected account</span>
                                    ) : canIssueAdministrator(account) ? (
                                      <button
                                        type="button"
                                        disabled={
                                          busy ||
                                          directory.isFetching ||
                                          directory.isError
                                        }
                                        onClick={() => {
                                          clearCredentialContext();
                                          setCreating(false);
                                          setMessage("");
                                          setError("");
                                          setIssuingAdministrator(account);
                                        }}
                                      >
                                        {account.administrator_onboarding_status ===
                                        "temporary_expired"
                                          ? "Reissue temporary password"
                                          : "Issue initial password"}
                                      </button>
                                    ) : account.administrator_onboarding_status ===
                                      "mfa_enrollment_pending" ? (
                                      <span>
                                        Trusted operator enrollment required
                                      </span>
                                    ) : account.administrator_onboarding_status ===
                                      "password_change_required" ? (
                                      <span>Awaiting account holder</span>
                                    ) : account.administrator_onboarding_status ===
                                      "active" ? (
                                      <span>Onboarding complete</span>
                                    ) : account.administrator_onboarding_status ===
                                      "deactivated" ? (
                                      <span>No onboarding action</span>
                                    ) : (
                                      <span>Operator review required</span>
                                    )
                                  ) : section === "Account recovery" ? (
                                    account.reactivation_eligible === true &&
                                    !locked &&
                                    account.managed &&
                                    !account.is_active &&
                                    !account.initial_activation_pending ? (
                                      <button
                                        disabled={busy}
                                        onClick={() => {
                                          clearCredentialContext();
                                          setError("");
                                          setMessage("");
                                          setReactivating(account);
                                        }}
                                      >
                                        Reactivate account
                                      </button>
                                    ) : (
                                      <button
                                        disabled={
                                          busy ||
                                          account.protected ||
                                          account.temporary_password_eligible !==
                                            true ||
                                          account.username === username
                                        }
                                        onClick={() => {
                                          if (
                                            window.confirm(
                                              `Issue a temporary password for ${account.username}? This invalidates existing credentials and sessions.`,
                                            )
                                          ) {
                                            void mutate(
                                              `administration/accounts/${account.id}/temporary-password/`,
                                              {},
                                              `Temporary password issued for ${account.username}.`,
                                              true,
                                            );
                                          }
                                        }}
                                      >
                                        Issue temporary password
                                      </button>
                                    )
                                  ) : locked ? (
                                    <span>Protected</span>
                                  ) : (
                                    <div className="bims-admin-actions">
                                      {section === "Staff accounts" &&
                                        (account.role !== null ||
                                          account.initial_role_assignment_eligible ===
                                            true) && (
                                          <button
                                            id={`assign-role-${account.username}`}
                                            disabled={
                                              busy ||
                                              !account.authorization_revision
                                            }
                                            onClick={(event) => {
                                              clearCredentialContext();
                                              roleButton.current =
                                                event.currentTarget;
                                              setAssigning(account);
                                              setSelectedRole("");
                                              setConfirmedRole(false);
                                            }}
                                          >
                                            {account.role === null
                                              ? "Assign role"
                                              : "Change role"}
                                          </button>
                                        )}{" "}
                                      {section === "Staff accounts" && (
                                        <button
                                          disabled={busy || !account.is_active}
                                          onClick={() =>
                                            accountAction(account, "deactivate")
                                          }
                                        >
                                          Deactivate
                                        </button>
                                      )}
                                      <button
                                        disabled={busy}
                                        onClick={() =>
                                          accountAction(
                                            account,
                                            "revoke-sessions",
                                          )
                                        }
                                      >
                                        Revoke sessions
                                      </button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                          {!directory.data.results.length && (
                            <tr>
                              <td colSpan={4}>No matching accounts.</td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                    <div className="bims-admin-toolbar">
                      <span>{directory.data.count} accounts</span>
                      <div className="bims-admin-actions">
                        <button
                          disabled={!directory.data.previous}
                          onClick={() => {
                            clearCredentialContext();
                            setPage((value) => value - 1);
                          }}
                        >
                          Previous
                        </button>
                        <span>Page {page}</span>
                        <button
                          disabled={!directory.data.next}
                          onClick={() => {
                            clearCredentialContext();
                            setPage((value) => value + 1);
                          }}
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </section>
            )}

          {canManage && section === "Roles & permissions" && (
            <section className="bims-admin-panel">
              <h2>Defined account roles</h2>
              {Object.entries(roles).map(([key, label]) => (
                <p key={key}>{label}</p>
              ))}
              <p>Capability grant management is not yet available.</p>
            </section>
          )}

          {canManage &&
            (
              ["Security events", "Audit trail", "System settings"] as string[]
            ).includes(section) && (
              <section className="bims-admin-panel">
                <h2>Not yet available</h2>
                <p>
                  This section requires additional security integration and
                  acceptance testing.
                </p>
              </section>
            )}
        </main>
      </div>
    </div>
  );
}
