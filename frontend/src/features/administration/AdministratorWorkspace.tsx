import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api";
import axios from "axios";
import PermissionsWorkspace from "./PermissionsWorkspace";
import SecurityEventsWorkspace from "./SecurityEventsWorkspace";
import "./administration.css";

function AccountRowActions({
  expandable,
  username,
  primary,
  children,
}: {
  expandable: boolean;
  username: string;
  primary?: ReactNode;
  children: ReactNode;
}) {
  const disclosure = useRef<HTMLDetailsElement>(null);

  if (!expandable) return <>{children}</>;

  return (
    <div className="bims-admin-visible-actions">
      {primary}
      <details
        ref={disclosure}
        className="bims-admin-row-disclosure"
        onKeyDown={(event) => {
          if (event.key === "Escape" && disclosure.current?.open) {
            event.preventDefault();
            event.stopPropagation();
            disclosure.current.open = false;
            disclosure.current.querySelector("summary")?.focus();
          }
        }}
      >
        <summary aria-label={`Actions for ${username}`}>More actions</summary>
        {children}
      </details>
    </div>
  );
}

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
  authenticator_recovery_eligible?: boolean;
  authenticator_recovery_pending?: boolean;
  session_revocation_eligible?: boolean;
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

const sectionDescriptions: Record<Section, string> = {
  Overview: "Manage system access and account security.",
  "Staff accounts": "Create staff identities and manage operational access.",
  "Roles & permissions": "Review the account roles defined in BIMS.",
  "System administrators":
    "Provision privileged identities and review onboarding.",
  "Account recovery":
    "Review eligibility, restore access and issue temporary credentials.",
  "Active sessions": "Manage account-wide session revocation.",
  "Security events": "Review recorded account and authentication activity.",
  "Audit trail": "Review administrative actions and accountability.",
  "System settings": "Review system configuration availability.",
};

function accountStatusTone(label: string) {
  if (label === "Active") return "success";
  if (label === "Deactivated") return "danger";
  if (/pending|awaiting|required|expired|not assigned/i.test(label)) {
    return "warning";
  }
  return "neutral";
}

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
  const [recoveringAuthenticator, setRecoveringAuthenticator] =
    useState<Account | null>(null);

  const [revokingSessions, setRevokingSessions] =
    useState<Account | null>(null);

  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [reviewed, setReviewed] = useState(false);

  function resetReactivation() {
    setRevokingSessions(null);
    setRecoveringAuthenticator(null);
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
    setRevokingSessions(null);
    setRecoveringAuthenticator(null);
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
      if (endpoint.endsWith("/revoke-sessions-reviewed/")) {
        const response = result.data;
        const expectedRevision = payload.expected_revision;
        const target = endpoint.match(
          /^administration\/accounts\/([1-9][0-9]*)\/revoke-sessions-reviewed\/$/,
        );

        if (
          result.status !== 200 ||
          !target ||
          typeof expectedRevision !== "string" ||
          !/^[1-9][0-9]{0,18}$/.test(expectedRevision) ||
          !response ||
          typeof response !== "object" ||
          Object.keys(response).length !== 3 ||
          !Number.isSafeInteger(response.account_id) ||
          String(response.account_id) !== target[1] ||
          response.sessions_revoked !== true ||
          response.authorization_revision !==
            String(BigInt(expectedRevision) + BigInt(1))
        ) {
          setError(
            "Session revocation could not be verified. It may already have been applied. Refresh and review the account.",
          );
          return false;
        }
      }

      if (endpoint.endsWith("/authenticator-recovery/")) {
        const response = result.data;
        const expectedRevision = payload.expected_revision;
        const target = endpoint.match(
          /^administration\/accounts\/([1-9][0-9]*)\/authenticator-recovery\/$/,
        );

        if (
          result.status !== 200 ||
          !target ||
          typeof expectedRevision !== "string" ||
          !/^[1-9][0-9]{0,18}$/.test(expectedRevision) ||
          !response ||
          typeof response !== "object" ||
          Object.keys(response).length !== 3 ||
          !Number.isSafeInteger(response.account_id) ||
          String(response.account_id) !== target[1] ||
          response.recovery_pending !== true ||
          typeof response.authorization_revision !== "string" ||
          response.authorization_revision !==
            String(BigInt(expectedRevision) + BigInt(1))
        ) {
          setError(
            "Recovery authorization could not be verified. It may already have been applied. Refresh and review the account before continuing.",
          );
          return false;
        }
      }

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
          endpoint.endsWith("/revoke-sessions-reviewed/")
            ? "Account state changed. Review the refreshed account before revoking sessions."
            : endpoint.endsWith("/authenticator-recovery/")
            ? "Recovery state changed. Refresh and review the administrator before continuing."
            : endpoint.endsWith("/administrator-credentials/")
              ? "Administrator state changed. Review the refreshed account before issuing credentials."
              : "Account setup changed. Review the refreshed account and select its role again.",
        );
        return false;
      }

      revalidateAccess();
      setError(
        endpoint.endsWith("/revoke-sessions-reviewed/")
          ? "Session revocation could not be confirmed. Refresh and review the account before continuing."
          : endpoint.endsWith("/authenticator-recovery/")
          ? "Recovery authorization could not be confirmed. Refresh and review the account before attempting another operation."
          : "The operation could not be completed. Refresh and verify account access.",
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

  function canRevokeSessions(account: Account) {
    const revision = account.authorization_revision;

    return (
      account.session_revocation_eligible === true &&
      account.managed === true &&
      account.protected === false &&
      account.is_active === true &&
      account.username !== username &&
      account.authenticator_recovery_pending !== true &&
      typeof revision === "string" &&
      /^[1-9][0-9]{0,18}$/.test(revision) &&
      (revision.length < 19 || revision < "9223372036854775807")
    );
  }

  async function submitSessionRevocation(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    const account = revokingSessions;

    if (
      !account ||
      !canRevokeSessions(account) ||
      !account.authorization_revision ||
      !directory.isSuccess ||
      directory.isError ||
      directory.isFetching ||
      !directory.data.results.some(
        (current) =>
          current.id === account.id &&
          current.authorization_revision === account.authorization_revision &&
          canRevokeSessions(current),
      ) ||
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
    ) {
      return;
    }

    const submittedCode = code;
    setCode("");

    await mutate(
      `administration/accounts/${account.id}/revoke-sessions-reviewed/`,
      {
        reason: reason.trim(),
        code: submittedCode,
        expected_revision: account.authorization_revision,
        review_confirmed: true,
      },
      `Sessions revoked for ${account.username}.`,
    );

    resetReactivation();
  }

  function canRecoverAuthenticator(account: Account) {
    const revision = account.authorization_revision;

    return (
      account.role === "system_admin" &&
      account.managed === true &&
      account.protected === false &&
      account.username !== username &&
      account.authenticator_recovery_eligible === true &&
      account.authenticator_recovery_pending === false &&
      typeof revision === "string" &&
      /^[1-9][0-9]{0,18}$/.test(revision) &&
      (revision.length < 19 || revision < "9223372036854775806")
    );
  }

  async function submitAuthenticatorRecovery(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    const account = recoveringAuthenticator;

    if (
      !account ||
      !canRecoverAuthenticator(account) ||
      !account.authorization_revision ||
      !directory.isSuccess ||
      directory.isError ||
      directory.isFetching ||
      !directory.data.results.some(
        (current) =>
          current.id === account.id &&
          current.authorization_revision === account.authorization_revision &&
          canRecoverAuthenticator(current),
      ) ||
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
    ) {
      return;
    }

    const submittedCode = code;
    setCode("");

    await mutate(
      `administration/accounts/${account.id}/authenticator-recovery/`,
      {
        reason: reason.trim(),
        code: submittedCode,
        expected_revision: account.authorization_revision,
        review_confirmed: true,
      },
      "Authenticator recovery authorized. Trusted operator enrollment is required.",
    );

    resetReactivation();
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
    if (action instanceof HTMLButtonElement) {
      const disclosure = action.closest("details");
      if (disclosure) disclosure.open = true;
      action.focus();
    }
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

  function openAccountRecovery(account: Account) {
    navigateSection("Account recovery");
    setSearch(account.username);
    setPage(1);
    setRoleFilter("");
    setStatusFilter("");
  }

  function accountAction(
    account: Account,
    action: "deactivate" | "revoke-sessions",
  ) {
    if (action === "revoke-sessions") {
      if (
        busy ||
        directory.isFetching ||
        directory.isError ||
        !canRevokeSessions(account)
      ) return;

      clearCredentialContext();
      setError("");
      setMessage("");
      setRevokingSessions(account);
      return;
    }

    const description = "Deactivate";

    if (!window.confirm(`${description} ${account.username}?`)) return;

    void mutate(
      `administration/accounts/${account.id}/${action}/`,
      {},
      `${description}: operation completed.`,
    );
  }

  const navigationGroups: {
    label: string;
    items: readonly Section[];
  }[] = [
    { label: "Overview", items: ["Overview"] },
    {
      label: "Accounts",
      items: ["Staff accounts", "Roles & permissions", "System administrators"],
    },
    {
      label: "Security",
      items: ["Account recovery", "Active sessions", "Security events"],
    },
    { label: "Audit", items: ["Audit trail"] },
    { label: "Settings", items: ["System settings"] },
  ];

  const activeGroup = navigationGroups.find((group) =>
    group.items.includes(section),
  );

  const canManage = overview.isSuccess && !overview.isError;

  return (
    <div className="bims-admin">
      <header className="bims-admin-header">
        <div className="bims-admin-brand">
          <strong>BIMS</strong>
          <span>System administration</span>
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
        <div className="bims-admin-navigation">
          <nav className="bims-admin-nav" aria-label="Administration">
            {navigationGroups.map((group) => {
              const expanded = activeGroup === group;
              const nested = group.items.length > 1;

              return (
                <div className="bims-admin-nav-group" key={group.label}>
                  <button
                    type="button"
                    className={expanded ? "is-active" : undefined}
                    aria-current={
                      !nested && expanded
                        ? "page"
                        : expanded
                          ? "true"
                          : undefined
                    }
                    aria-expanded={nested ? expanded : undefined}
                    onClick={() => {
                      const destination = group.items[0];
                      if (destination) navigateSection(destination);
                    }}
                  >
                    <span>{group.label}</span>
                    {nested && (
                      <span
                        className="bims-admin-nav-chevron"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  {nested && expanded && (
                    <nav
                      className="bims-admin-subnav"
                      aria-label={`${group.label} sections`}
                    >
                      {group.items.map((item) => (
                        <button
                          key={item}
                          type="button"
                          aria-current={section === item ? "page" : undefined}
                          onClick={() => navigateSection(item)}
                        >
                          {item}
                        </button>
                      ))}
                    </nav>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        <main className="bims-admin-content">
          <h1>{section}</h1>
          <p className="bims-admin-muted">{sectionDescriptions[section]}</p>

          {logoutError && <p role="alert">{logoutError}</p>}
          {error && <p role="alert">{error}</p>}
          {message && <p role="status">{message}</p>}
          {assigning && (
            <section
              className="bims-admin-panel bims-admin-form-panel"
              aria-labelledby="role-assignment-title"
            >
              <h2 id="role-assignment-title">
                {assigning.role === null
                  ? "Assign initial role"
                  : "Change role"}
              </h2>
              <div className="bims-admin-form-identity">
                <small>Account holder</small>
                <strong>{assigning.display_name}</strong>
                <span>{assigning.username}</span>
                <small>Current role</small>
                <span>
                  {assigning.role ? roles[assigning.role] : "Role not assigned"}
                </span>
              </div>
              <p className="bims-admin-security-note">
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
                    className="bims-admin-primary"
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
              className="bims-admin-panel bims-reactivation bims-admin-form-panel"
              aria-labelledby="reactivation-heading"
            >
              <h2 id="reactivation-heading">Review account reactivation</h2>
              <div className="bims-admin-form-identity">
                <small>Account holder</small>
                <strong>{reactivating.display_name}</strong>
                <span>{reactivating.username}</span>
                <small>Current role</small>
                <span>
                  {reactivating.role
                    ? roles[reactivating.role]
                    : "Role not assigned"}
                </span>
              </div>
              <p className="bims-admin-security-note">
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
                    className="bims-admin-authenticator-code"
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
          {recoveringAuthenticator && section === "Account recovery" && (
            <section
              className="bims-admin-panel bims-reactivation bims-admin-form-panel"
              aria-labelledby="authenticator-recovery-heading"
            >
              <h2 id="authenticator-recovery-heading">
                Review authenticator recovery
              </h2>

              <div className="bims-admin-form-identity">
                <small>Administrator</small>
                <strong>{recoveringAuthenticator.display_name}</strong>
                <span>{recoveringAuthenticator.username}</span>
                <small>Current role</small>
                <span>System Administrator</span>
              </div>

              <p className="bims-admin-security-note">
                The existing authenticator and sessions will be invalidated.
                A trusted server operator must enroll a replacement authenticator.
                The account identity, role and password will be preserved.
              </p>

              <form
                className="bims-admin-form"
                onSubmit={submitAuthenticatorRecovery}
                autoComplete="off"
              >
                <label>
                  Recovery justification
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
                  I have verified the account holder's identity and reviewed
                  the consequences of authenticator recovery.
                </label>

                <label>
                  Your authenticator code
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    required
                    maxLength={6}
                    value={code}
                    disabled={busy}
                    onChange={(event) =>
                      setCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))
                    }
                  />
                </label>

                <small>
                  Use a fresh code from your own authenticator.
                  This operation does not enroll a replacement device.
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
                    className="bims-admin-danger-action"
                    disabled={
                      busy ||
                      directory.isFetching ||
                      directory.isError ||
                      !reviewed ||
                      reason.trim().length < 10 ||
                      code.length !== 6
                    }
                  >
                    {busy ? "Authorizing..." : "Authorize recovery"}
                  </button>
                </div>
              </form>
            </section>
          )}

          {revokingSessions &&
            (section === "Active sessions" ||
              section === "Staff accounts") && (
            <section
              className="bims-admin-panel bims-reactivation bims-admin-form-panel"
              aria-labelledby="session-revocation-heading"
            >
              <h2 id="session-revocation-heading">
                Review session revocation
              </h2>

              <div className="bims-admin-form-identity">
                <small>Account holder</small>
                <strong>{revokingSessions.display_name}</strong>
                <span>{revokingSessions.username}</span>
                <small>Current role</small>
                <span>
                  {revokingSessions.role
                    ? roles[revokingSessions.role]
                    : "Role not assigned"}
                </span>
              </div>

              <p className="bims-admin-security-note">
                Previously authenticated sessions will become invalid.
                The account holder must sign in again.
                Their identity, password, role and permissions will
                remain unchanged.
              </p>

              <form
                className="bims-admin-form"
                onSubmit={submitSessionRevocation}
                autoComplete="off"
              >
                <label>
                  Reason for revocation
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
                  I have reviewed the consequences of revoking
                  this account's sessions.
                </label>

                <label>
                  Your authenticator code
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    required
                    maxLength={6}
                    value={code}
                    disabled={busy}
                    onChange={(event) =>
                      setCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))
                    }
                  />
                </label>

                <small>
                  Use a fresh code from your own authenticator.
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
                    className="bims-admin-danger-action"
                    disabled={
                      busy ||
                      directory.isFetching ||
                      directory.isError ||
                      !reviewed ||
                      reason.trim().length < 10 ||
                      code.length !== 6
                    }
                  >
                    {busy ? "Revoking..." : "Confirm session revocation"}
                  </button>
                </div>
              </form>
            </section>
          )}

          {credential && (
            <section
              className="bims-admin-panel bims-admin-credential-panel"
              aria-label="One-time temporary password"
            >
              <h2>Temporary password</h2>
              <p>
                Hand directly and privately to the verified account holder. This
                display clears after one minute or when you leave this screen.
                Credential validity: {credential.expires / 3600} hours. The
                account holder must change it before workspace access.
              </p>
              <div className="bims-admin-credential-value">
                <small>One-time temporary password</small>
                <code>{credential.password}</code>
              </div>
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
                  <section
                    className="bims-admin-panel bims-admin-metric"
                    key={label}
                  >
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
                <div className="bims-admin-shortcuts">
                  {(
                    [
                      [
                        "Staff accounts",
                        "Open staff directory",
                        "Create identities and assign roles.",
                      ],
                      [
                        "System administrators",
                        "Open administrator directory",
                        "Review privileged account onboarding.",
                      ],
                      [
                        "Account recovery",
                        "Open account recovery",
                        "Restore access and issue credentials.",
                      ],
                      [
                        "Active sessions",
                        "Manage account sessions",
                        "Revoke account-wide sessions.",
                      ],
                    ] as const
                  ).map(([destination, label, description]) => (
                    <button
                      key={destination}
                      type="button"
                      aria-label={label}
                      onClick={() => navigateSection(destination)}
                    >
                      <strong>{label}</strong>
                      <small>{description}</small>
                      <span aria-hidden="true">›</span>
                    </button>
                  ))}
                </div>
              </section>
            </>
          )}

          {canManage &&
            (section === "Staff accounts" ||
              section === "System administrators" ||
              section === "Active sessions" ||
              section === "Account recovery") && (
              <section className="bims-admin-panel bims-admin-directory">
                <div className="bims-admin-directory-heading">
                  <h2>Account directory</h2>
                  <p className="bims-admin-muted">
                    Search and review accounts before taking action.
                  </p>
                </div>
                <div className="bims-admin-toolbar bims-admin-filters">
                  <label className="bims-admin-search-field">
                    <span>Search</span>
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
                  </label>
                  {section !== "System administrators" && (
                    <>
                      <label>
                        <span>Role</span>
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
                      </label>
                      <label>
                        <span>Status</span>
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
                      </label>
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
                      type="button"
                      disabled={busy}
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
                      className="bims-admin-form bims-reactivation bims-admin-form-panel"
                      onSubmit={submitAdministratorCredentials}
                      autoComplete="off"
                    >
                      <h2>
                        {issuingAdministrator.administrator_onboarding_status ===
                        "temporary_expired"
                          ? "Reissue temporary password"
                          : "Issue initial password"}
                      </h2>
                      <div className="bims-admin-form-identity">
                        <small>Administrator</small>
                        <strong>{issuingAdministrator.display_name}</strong>
                        <span>{issuingAdministrator.username}</span>
                        <small>Account role</small>
                        <span>System Administrator</span>
                      </div>
                      <p className="bims-admin-security-note">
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
                          className="bims-admin-authenticator-code"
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
                      className="bims-admin-form bims-reactivation bims-admin-form-panel"
                      onSubmit={createAdministrator}
                      autoComplete="off"
                    >
                      <h2>New administrator identity</h2>
                      <p className="bims-admin-security-note">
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
                          className="bims-admin-authenticator-code"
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
                      <div className="bims-admin-actions">
                        <button
                          type="submit"
                          className="bims-admin-primary"
                          disabled={
                            busy ||
                            reason.trim().length < 10 ||
                            code.length !== 6
                          }
                        >
                          Create administrator
                        </button>
                      </div>
                    </form>
                  )}

                {creating && (
                  <form
                    className="bims-admin-form bims-admin-form-panel"
                    onSubmit={createAccount}
                  >
                    <h2>New staff identity</h2>
                    <p className="bims-admin-form-description">
                      Create the account identity first. Role assignment and
                      initial password issuance are separate operations.
                    </p>
                    <label>
                      Username
                      <input name="username" required maxLength={150} />
                    </label>
                    <label>
                      Display name
                      <input name="display_name" required maxLength={150} />
                    </label>
                    <div className="bims-admin-actions">
                      <button className="bims-admin-primary" disabled={busy}>
                        Create staff identity
                      </button>
                    </div>
                  </form>
                )}

                {section === "Active sessions" && (
                  <p>
                    Revoke previously authenticated sessions for an account.
                    Account status does not indicate whether a user is online.
                    Individual device activity and session counts are not tracked.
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
                    <div
                      className="bims-admin-table-wrap"
                      role="region"
                      aria-label="Account directory table"
                      tabIndex={0}
                    >
                      <table aria-label={`${section} directory`}>
                        <thead>
                          <tr>
                            <th scope="col">
                              {section === "System administrators"
                                ? "Administrator"
                                : "Staff member"}
                            </th>
                            <th scope="col">Role</th>
                            <th scope="col">Status</th>
                            <th scope="col">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {directory.data.results.map((account) => {
                            const locked =
                              account.protected ||
                              account.username === username ||
                              account.role === "system_admin";

                            const statusLabel =
                              section === "System administrators"
                                ? (administratorStatuses[
                                    account.administrator_onboarding_status ??
                                      ""
                                  ] ?? "Account review required")
                                : account.lifecycle_status
                                  ? (statusLabels[account.lifecycle_status] ??
                                    "Account review required")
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
                                          : "Inactive: activation review required";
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
                                  <span
                                    className="bims-admin-account-status"
                                    data-tone={accountStatusTone(statusLabel)}
                                  >
                                    {statusLabel}
                                  </span>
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
                                    account.authenticator_recovery_pending === true ? (
                                      <span>Awaiting operator enrollment</span>
                                    ) : canRecoverAuthenticator(account) ? (
                                      <button
                                        type="button"
                                        disabled={busy || directory.isFetching}
                                        onClick={() => {
                                          clearCredentialContext();
                                          setError("");
                                          setMessage("");
                                          setRecoveringAuthenticator(account);
                                        }}
                                      >
                                        Recover authenticator
                                      </button>
                                    ) : account.reactivation_eligible === true &&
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
                                  ) : section === "Active sessions" ? (
                                    canRevokeSessions(account) ? (
                                      <button
                                        type="button"
                                        className="bims-admin-danger-action"
                                        disabled={busy || directory.isFetching}
                                        onClick={() =>
                                          accountAction(account, "revoke-sessions")
                                        }
                                      >
                                        Revoke sessions
                                      </button>
                                    ) : (
                                      <span>
                                        {account.username === username
                                          ? "Current account"
                                          : account.authenticator_recovery_pending
                                            ? "Recovery pending"
                                            : "Unavailable"}
                                      </span>
                                    )
                                  ) : locked ? (
                                    <span>Protected</span>
                                  ) : (
                                    <>
                                      {section === "Staff accounts" &&
                                        account.reactivation_eligible ===
                                          true &&
                                        account.managed &&
                                        !account.is_active &&
                                        !account.initial_activation_pending && (
                                          <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() =>
                                              openAccountRecovery(account)
                                            }
                                          >
                                            Review reactivation
                                          </button>
                                        )}
                                      {section === "Staff accounts" &&
                                        account.temporary_password_eligible ===
                                          true &&
                                        !(
                                          account.reactivation_eligible ===
                                            true &&
                                          account.managed &&
                                          !account.is_active &&
                                          !account.initial_activation_pending
                                        ) && (
                                          <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() =>
                                              openAccountRecovery(account)
                                            }
                                          >
                                            Open password recovery
                                          </button>
                                        )}
                                      <AccountRowActions
                                        expandable={
                                          section === "Staff accounts"
                                        }
                                        username={account.username}
                                        primary={
                                          <>
                                            {account.is_active && (
                                              <button
                                                type="button"
                                                className="bims-admin-danger-action"
                                                disabled={
                                                  busy || !account.is_active
                                                }
                                                onClick={() =>
                                                  accountAction(
                                                    account,
                                                    "deactivate",
                                                  )
                                                }
                                              >
                                                Deactivate
                                              </button>
                                            )}
                                            {account.role === null &&
                                              account.initial_role_assignment_eligible ===
                                                true && (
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
                                              )}
                                          </>
                                        }
                                      >
                                        <div className="bims-admin-actions">
                                          {section === "Staff accounts" &&
                                            account.role !== null && (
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
                                            )}
                                          {section === "Staff accounts" &&
                                            !account.is_active && (
                                              <button
                                                type="button"
                                                className="bims-admin-danger-action"
                                                disabled={
                                                  busy || !account.is_active
                                                }
                                                onClick={() =>
                                                  accountAction(
                                                    account,
                                                    "deactivate",
                                                  )
                                                }
                                              >
                                                Deactivate
                                              </button>
                                            )}
                                          <button
                                            disabled={busy || directory.isFetching || !canRevokeSessions(account)}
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
                                      </AccountRowActions>
                                    </>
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
                    <div className="bims-admin-toolbar bims-admin-pagination">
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
            <PermissionsWorkspace username={username} />
          )}

          {canManage && section === "Security events" && (
            <SecurityEventsWorkspace
              key="security-events"
              username={username}
              scope="security-events"
            />
          )}

          {canManage && section === "Audit trail" && (
            <SecurityEventsWorkspace
              key="administrative-audit"
              username={username}
              scope="administrative-audit"
            />
          )}

          {canManage && section === "System settings" && (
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
