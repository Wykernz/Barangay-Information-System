import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api";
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

const sections = [
  "Overview",
  "Staff accounts",
  "Roles & permissions",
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
  const [creating, setCreating] = useState(false);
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
  }

  useEffect(() => {
    return () => pending.current?.abort();
  }, []);

  const clearCredentialContext = useCallback(() => {
    pending.current?.abort();
    setCredential(null);
    setReactivating(null);
    setReason("");
    setCode("");
    setReviewed(false);
  }, []);

  function navigateSection(nextSection: Section) {
    clearCredentialContext();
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

  const directory = useQuery({
    queryKey: ["administration", username, "accounts", search, page],
    queryFn: async ({ signal }) =>
      (
        await api.get<Directory>("administration/accounts/", {
          signal,
          params: { search, page },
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
      setMessage(success);
      if (disclose) {
        if (
          typeof result.data?.temporary_password !== "string" ||
          !result.data.temporary_password ||
          typeof result.data?.expires_in_seconds !== "number" ||
          !Number.isSafeInteger(result.data.expires_in_seconds) ||
          result.data.expires_in_seconds <= 0
        )
          throw new Error("Invalid credential response.");
        setCredential({
          password: result.data.temporary_password,
          expires: result.data.expires_in_seconds,
        });
      }
      return true;
    } catch {
      if (controller.signal.aborted) return false;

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

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const success = await mutate(
      "administration/accounts/",
      {
        username: String(data.get("username")),
        display_name: String(data.get("display_name")),
        role: String(data.get("role")),
      },
      "Account created. Use Account recovery to issue its initial temporary password.",
    );
    if (success) {
      setCreating(false);
      setSearch("");
      setPage(1);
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
                  {section === "Staff accounts" && (
                    <button
                      className="bims-admin-primary"
                      onClick={() => setCreating(!creating)}
                    >
                      {creating ? "Cancel" : "Add staff"}
                    </button>
                  )}
                </div>

                {creating && (
                  <form className="bims-admin-form" onSubmit={createAccount}>
                    <h2>New staff account</h2>
                    <label>
                      Username
                      <input name="username" required maxLength={150} />
                    </label>
                    <label>
                      Display name
                      <input name="display_name" required maxLength={150} />
                    </label>
                    <label>
                      Role
                      <select name="role" defaultValue="barangay_staff">
                        {assignableRoles.map((role) => (
                          <option key={role} value={role}>
                            {roles[role]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button className="bims-admin-primary" disabled={busy}>
                      Create inactive account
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
                  <p role="alert">Unable to load the staff directory.</p>
                )}

                {directory.isSuccess && !directory.isError && (
                  <>
                    <div className="bims-admin-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Staff member</th>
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
                                  {section === "Staff accounts" && !locked ? (
                                    <select
                                      aria-label={`Role for ${account.username}`}
                                      value={account.role ?? ""}
                                      disabled={busy}
                                      onChange={(event) => {
                                        const role = event.target.value;
                                        if (
                                          window.confirm(
                                            "Change role? This disables the account until reactivation.",
                                          )
                                        ) {
                                          void mutate(
                                            `administration/accounts/${account.id}/role/`,
                                            { role },
                                            "Role updated.",
                                          );
                                        }
                                      }}
                                    >
                                      {assignableRoles.map((role) => (
                                        <option key={role} value={role}>
                                          {roles[role]}
                                        </option>
                                      ))}
                                    </select>
                                  ) : account.role ? (
                                    roles[account.role]
                                  ) : (
                                    "Legacy account"
                                  )}
                                </td>
                                <td>
                                  {account.is_active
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
                                  {section === "Account recovery" ? (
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
                                          (!account.is_active &&
                                            !account.initial_activation_pending) ||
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
