import {
  useRef as usePermissionRequestRef,
  useState as usePermissionRequestState,
} from "react";
import {
  useQueryClient as usePermissionQueryClient,
} from "@tanstack/react-query";
import type {
  PermissionChangeInput,
} from "./PermissionChangeForm";

import { useEffect, useState } from "react";
import PermissionChangeForm from "./PermissionChangeForm";
import { useQuery } from "@tanstack/react-query";
import axios from "axios";
import { api } from "../../api";

type Account = {
  id: number;
  username: string;
  display_name: string;
  role: string | null;
  is_active: boolean;
};

type Directory = {
  count: number;
  next: string | null;
  previous: string | null;
  results: Account[];
};

type Decision = "allowed" | "restricted" | "denied";

type Capability = {
  capability: string;
  decision: Decision;
};

type Grant = {
  capability: string;
  resource: string;
  record_id: string | null;
  scope: "global" | "record";
  policy_compatible: boolean;
};

type PermissionReview = {
  accountId: number;
  revision: string;
  operation: "grant" | "revoke";
  storedGrant?: Grant;
};

type AssignableCapability = {
  capability: string;
  resources: string[];
};

type Permissions = {
  permission_editing_eligible: boolean;
  assignable_capabilities: AssignableCapability[];
  account_id: number;
  username: string;
  display_name: string;
  role: string | null;
  authorization_revision: string | null;
  managed: boolean;
  protected: boolean;
  is_active: boolean;
  password_change_required: boolean;
  policy_available: boolean;
  grants_require_review: boolean;
  capabilities: Capability[];
  grants: Grant[];
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function label(value: string) {
  return value
    .replace(/[._]/g, " ")
    .replace(/\\b\\w/g, (letter) => letter.toUpperCase());
}

function invalid(): never {
  throw new Error("Invalid permission response.");
}

function validateDirectory(value: unknown): Directory {
  if (
    !isObject(value) ||
    typeof value.count !== "number" ||
    !Number.isSafeInteger(value.count) ||
    value.count < 0 ||
    !Array.isArray(value.results) ||
    !(value.next === null || typeof value.next === "string") ||
    !(value.previous === null || typeof value.previous === "string")
  ) {
    invalid();
  }

  const seen = new Set<number>();

  for (const account of value.results) {
    if (
      !isObject(account) ||
      typeof account.id !== "number" ||
      !Number.isSafeInteger(account.id) ||
      account.id <= 0 ||
      seen.has(account.id) ||
      typeof account.username !== "string" ||
      typeof account.display_name !== "string" ||
      !(account.role === null || typeof account.role === "string") ||
      typeof account.is_active !== "boolean"
    ) {
      invalid();
    }
    seen.add(account.id);
  }

  return value as unknown as Directory;
}

function validatePermissions(
  value: unknown,
  accountId: number,
): Permissions {
  if (
    !isObject(value) ||
    value.account_id !== accountId ||
    typeof value.username !== "string" ||
    typeof value.display_name !== "string" ||
    !(value.role === null || typeof value.role === "string") ||
    !(
      value.authorization_revision === null ||
      (
        typeof value.authorization_revision === "string" &&
        /^[0-9]+$/.test(value.authorization_revision)
      )
    ) ||
    !Array.isArray(value.capabilities) ||
    !Array.isArray(value.grants) ||
    !Array.isArray(value.assignable_capabilities)
  ) {
    invalid();
  }

  for (const key of [
    "managed",
    "protected",
    "is_active",
    "password_change_required",
    "policy_available",
    "grants_require_review",
    "permission_editing_eligible",
  ]) {
    if (typeof value[key] !== "boolean") invalid();
  }

  const seen = new Set<string>();

  for (const item of value.capabilities) {
    if (
      !isObject(item) ||
      typeof item.capability !== "string" ||
      seen.has(item.capability) ||
      !["allowed", "restricted", "denied"].includes(
        String(item.decision),
      )
    ) {
      invalid();
    }
    seen.add(item.capability);
  }

  for (const grant of value.grants) {
    if (
      !isObject(grant) ||
      typeof grant.capability !== "string" ||
      typeof grant.resource !== "string" ||
      !(grant.record_id === null || typeof grant.record_id === "string") ||
      !["global", "record"].includes(String(grant.scope)) ||
      typeof grant.policy_compatible !== "boolean"
    ) {
      invalid();
    }
  }

  const assignableSeen = new Set<string>();

  for (const item of value.assignable_capabilities) {
    if (
      !isObject(item) ||
      typeof item.capability !== "string" ||
      item.capability !== "resident.view" ||
      assignableSeen.has(item.capability) ||
      !Array.isArray(item.resources) ||
      item.resources.length !== 1 ||
      item.resources[0] !== "resident"
    ) {
      invalid();
    }

    const restricted = value.capabilities.some(
      (entry) =>
        isObject(entry) &&
        entry.capability === item.capability &&
        entry.decision === "restricted",
    );

    if (!restricted) invalid();

    assignableSeen.add(item.capability);
  }

  if (
    value.permission_editing_eligible === true &&
    (
      value.protected !== false ||
      value.managed !== true ||
      value.is_active !== true ||
      value.password_change_required !== false ||
      value.policy_available !== true ||
      typeof value.authorization_revision !== "string" ||
      !/^[1-9][0-9]{0,18}$/.test(
        value.authorization_revision
      ) ||
      (
        value.authorization_revision.length === 19 &&
        value.authorization_revision >=
          "9223372036854775807"
      )
    )
  ) {
    invalid();
  }

  if (
    value.assignable_capabilities.length > 0 &&
    (
      value.permission_editing_eligible !== true ||
      value.grants_require_review !== false
    )
  ) {
    invalid();
  }

  return value as unknown as Permissions;
}

function errorMessage(error: unknown) {
  const status = axios.isAxiosError(error)
    ? error.response?.status
    : undefined;

  if (status === 401 || status === 403) {
    return "Your administrator session could not authorize this request.";
  }

  if (status === 404) {
    return "The requested account or permission service is unavailable.";
  }

  return "Unable to retrieve valid account permission information.";
}

export default function IndividualPermissionViewer({
  username,
}: {
  username: string;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const [permissionSearch, setPermissionSearch] = useState("");
  const [review, setReview] = useState<PermissionReview | null>(null);
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    function disconnected() {
      setOnline(false);
      setReview(null);
    }

    function connected() {
      setReview(null);
      setOnline(true);
    }

    function visibilityChanged() {
      if (document.hidden) setReview(null);
    }

    window.addEventListener("offline", disconnected);
    window.addEventListener("online", connected);
    document.addEventListener("visibilitychange", visibilityChanged);

    return () => {
      window.removeEventListener("offline", disconnected);
      window.removeEventListener("online", connected);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, []);

  const directory = useQuery({
    queryKey: ["administration", username, "permission-directory", search, page],
    queryFn: async ({ signal }) =>
      validateDirectory(
        (
          await api.get<unknown>("administration/accounts/", {
            signal,
            params: { search, page },
          })
        ).data,
      ),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: "always",
  });

  const permissions = useQuery({
    queryKey: ["administration", username, "individual-permissions", selected],
    enabled: selected !== null,
    queryFn: async ({ signal }) => {
      if (selected === null) invalid();

      const response = await api.get<unknown>(
        `administration/accounts/${selected}/permissions/`,
        { signal },
      );

      return validatePermissions(response.data, selected);
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  const permissionClient = usePermissionQueryClient();
  const requestRef =
    usePermissionRequestRef<AbortController | null>(null);
  const mountedRef = usePermissionRequestRef(false);
  const [saving, setSaving] =
    usePermissionRequestState(false);

  const [reconciliation, setReconciliation] =
    usePermissionRequestState<{
      accountId: number;
      revision: string;
      uncertain: boolean;
    } | null>(null);
  const [submissionNotice, setSubmissionNotice] =
    usePermissionRequestState("");
  const [submissionError, setSubmissionError] =
    usePermissionRequestState("");

  useEffect(() => {
    mountedRef.current = true;

    function interrupt() {
      requestRef.current?.abort();
      setReview(null);
    }

    function visibilityChanged() {
      if (document.hidden) {
        interrupt();
      } else {
        void permissionClient.invalidateQueries({
          queryKey: ["administration", username],
        });
      }
    }

    function reconnect() {
      void permissionClient.invalidateQueries({
        queryKey: ["administration", username],
      });
    }

    window.addEventListener("offline", interrupt);
    window.addEventListener("online", reconnect);
    document.addEventListener(
      "visibilitychange", visibilityChanged,
    );

    return () => {
      mountedRef.current = false;
      requestRef.current?.abort();
      window.removeEventListener("offline", interrupt);
      window.removeEventListener("online", reconnect);
      document.removeEventListener(
        "visibilitychange", visibilityChanged,
      );
    };
  }, [permissionClient, username]);

  useEffect(() => {
    if (directory.isError || permissions.isError) {
      requestRef.current?.abort();
      setReview(null);
      void permissionClient.invalidateQueries({
        queryKey: ["administrator-mfa", username],
      });
    }
  }, [
    directory.isError,
    permissions.isError,
    permissionClient,
    username,
  ]);

  const directoryReady =
    directory.isSuccess &&
    directory.isFetchedAfterMount &&
    !directory.isError &&
    directory.fetchStatus === "idle";

  const current =
    directoryReady &&
    directory.data?.results.some(
      (account) => account.id === selected
    ) &&
    permissions.isSuccess &&
    permissions.isFetchedAfterMount &&
    !permissions.isError &&
    permissions.fetchStatus === "idle"
      ? permissions.data
      : undefined;

  const editingAllowed =
    online &&
    !saving &&
    reconciliation === null &&
    !document.hidden &&
    current?.username !== username &&
    current?.permission_editing_eligible === true &&
    typeof current.authorization_revision === "string";

  const assignmentAllowed =
    editingAllowed &&
    current?.grants_require_review === false &&
    current.assignable_capabilities.some(
      (item) =>
        item.capability === "resident.view" &&
        item.resources.includes("resident"),
    );

  const activeReview =
    review &&
    current &&
    editingAllowed &&
    review.accountId === current.account_id &&
    review.revision === current.authorization_revision &&
    (
      review.operation === "grant"
        ? assignmentAllowed
        : current.grants.some(
            (grant) =>
              grant.capability === review.storedGrant?.capability &&
              grant.resource === review.storedGrant?.resource &&
              grant.record_id === review.storedGrant?.record_id &&
              grant.policy_compatible ===
                review.storedGrant?.policy_compatible,
          )
    )
      ? review
      : null;

  useEffect(() => {
    if (review && !activeReview) setReview(null);
  }, [review, activeReview]);

  function openReview(
    operation: "grant" | "revoke",
    storedGrant?: Grant,
  ) {
    if (
      !current ||
      !editingAllowed ||
      !current.authorization_revision ||
      !navigator.onLine ||
      document.hidden ||
      (operation === "grant" && !assignmentAllowed) ||
      (operation === "revoke" && !storedGrant)
    ) {
      return;
    }

    if (requestRef.current) return;

    setSubmissionNotice("");
    setSubmissionError("");

    setReview({
      accountId: current.account_id,
      revision: current.authorization_revision,
      operation,
      storedGrant,
    });
  }

  async function submitPermission(
    input: PermissionChangeInput,
  ) {
    if (
      !activeReview ||
      !current ||
      !editingAllowed ||
      requestRef.current ||
      !navigator.onLine ||
      document.hidden ||
      input.expected_revision !== activeReview.revision ||
      input.review_confirmed !== true
    ) return;

    const operation = activeReview.operation;
    const accountId = activeReview.accountId;
    const revision = activeReview.revision;

    const uuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

    if (
      !/^[1-9][0-9]{0,18}$/.test(revision) ||
      BigInt(revision) >= 9223372036854775807n
    ) return;

    if (operation === "grant") {
      if (
        !assignmentAllowed ||
        input.capability !== "resident.view" ||
        input.resource !== "resident" ||
        input.record_id === null ||
        !uuid.test(input.record_id)
      ) return;
    } else {
      const grant = activeReview.storedGrant;

      if (
        !grant ||
        input.capability !== grant.capability ||
        input.resource !== grant.resource ||
        input.record_id !== grant.record_id ||
        (
          input.record_id === null
            ? input.resource !== ""
            : !input.resource || !uuid.test(input.record_id)
        )
      ) return;
    }

    const expectedRevision =
      (BigInt(revision) + 1n).toString();

    const controller = new AbortController();
    requestRef.current = controller;

    setSaving(true);
    setReview(null);
    setSubmissionNotice("");
    setSubmissionError("");

    let submitted = false;
    let confirmed = false;
    let uncertain = false;

    try {
      await api.get("auth/csrf/", {
        signal: controller.signal,
      });

      controller.signal.throwIfAborted();

      if (!navigator.onLine || document.hidden) {
        controller.abort();
        controller.signal.throwIfAborted();
      }

      submitted = true;
      uncertain = true;

      setReconciliation({
        accountId,
        revision,
        uncertain: true,
      });

      const response = await api.post<unknown>(
        `administration/accounts/${accountId}/permissions/${operation}/`,
        input,
        { signal: controller.signal },
      );

      controller.signal.throwIfAborted();

      const data = response.data;

      if (
        response.status !== 200 ||
        !data ||
        typeof data !== "object"
      ) {
        throw new Error("Invalid permission response.");
      }

      const result = data as Record<string, unknown>;

      if (
        result.account_id !== accountId ||
        result.operation !== operation ||
        result.capability !== input.capability ||
        result.resource !== input.resource ||
        result.record_id !== input.record_id ||
        result.authorization_revision !== expectedRevision
      ) {
        throw new Error("Invalid permission response.");
      }

      confirmed = true;
      uncertain = false;

      if (mountedRef.current) {
        setReconciliation({
          accountId,
          revision: expectedRevision,
          uncertain: false,
        });
      }

    } catch (error) {
      const status = axios.isAxiosError(error)
        ? error.response?.status
        : undefined;

      uncertain =
        submitted &&
        ![400, 401, 403, 409, 429].includes(
          status ?? 0,
        );

      if (mountedRef.current) {
        setReconciliation(
          submitted
            ? { accountId, revision, uncertain }
            : null,
        );
      }

      let message =
        "The operation could not be confirmed. It may have completed. Verify the stored permissions before retrying.";

      if (!submitted) {
        message = "Permission submission did not start.";
      } else if (status === 400) {
        message = "The request was rejected. Review the account and permission details.";
      } else if (status === 401 || status === 403) {
        message = "Authorization or authenticator verification failed.";
      } else if (status === 409) {
        message = "The account authorization changed or the requested permission is unavailable.";
      } else if (status === 429) {
        message = "Too many attempts. Wait before starting a new review.";
      } else if (status === 503) {
        message = "The security service is unavailable. Verify the stored permissions before retrying.";
      }

      if (mountedRef.current) {
        setSubmissionError(message);
      }

      if (status === 401 || status === 403) {
        void permissionClient.invalidateQueries({
          queryKey: ["administrator-mfa", username],
        });
      }

    } finally {
      try {
        await permissionClient.invalidateQueries({
          queryKey: ["administration", username],
          refetchType: "none",
        });

        if (
          mountedRef.current &&
          navigator.onLine &&
          !document.hidden
        ) {
          await permissionClient.refetchQueries(
            {
              queryKey: ["administration", username],
              type: "active",
            },
            { throwOnError: true },
          );

          if (
            mountedRef.current &&
            !uncertain &&
            !controller.signal.aborted &&
            navigator.onLine &&
            !document.hidden
          ) {
            if (submitted) {
              const refreshed =
                permissionClient.getQueryData<Permissions>([
                  "administration",
                  username,
                  "individual-permissions",
                  accountId,
                ]);

              const minimumRevision = confirmed
                ? expectedRevision
                : revision;

              if (
                !refreshed ||
                refreshed.account_id !== accountId ||
                typeof refreshed.authorization_revision !== "string" ||
                !/^[1-9][0-9]{0,18}$/.test(
                  refreshed.authorization_revision,
                ) ||
                BigInt(refreshed.authorization_revision) <
                  BigInt(minimumRevision)
              ) {
                throw new Error(
                  "Refreshed authorization revision is stale.",
                );
              }
            }

            setReconciliation(null);
          }

          if (
            confirmed &&
            mountedRef.current &&
            !controller.signal.aborted &&
            navigator.onLine &&
            !document.hidden
          ) {
            setSubmissionNotice(
              operation === "grant"
                ? "Permission assignment confirmed. Review the refreshed stored grants."
                : "Permission revocation confirmed. Review the refreshed stored grants.",
            );
          }
        }
      } catch {
        if (mountedRef.current) {
          setSubmissionError(
            confirmed
              ? "The server confirmed the change, but refreshing failed. Refresh permissions before making another change."
              : "The resulting permission state could not be verified. Refresh before retrying.",
          );
        }
      } finally {
        if (requestRef.current === controller) {
          requestRef.current = null;
          if (mountedRef.current) setSaving(false);
        }
      }
    }
  }

  async function reconcilePermissions() {
    if (
      !reconciliation ||
      saving ||
      requestRef.current ||
      !navigator.onLine ||
      document.hidden ||
      selected !== reconciliation.accountId
    ) return;

    const controller = new AbortController();
    requestRef.current = controller;

    setSaving(true);
    setReview(null);
    setSubmissionNotice("");

    try {
      const result = await permissions.refetch({
        throwOnError: true,
      });

      controller.signal.throwIfAborted();

      if (
        !mountedRef.current ||
        !navigator.onLine ||
        document.hidden
      ) return;

      const refreshed = result.data;

      if (
        !refreshed ||
        refreshed.account_id !== reconciliation.accountId ||
        typeof refreshed.authorization_revision !== "string" ||
        !/^[1-9][0-9]{0,18}$/.test(
          refreshed.authorization_revision,
        )
      ) {
        throw new Error("Invalid reconciliation response.");
      }

      const refreshedRevision =
        BigInt(refreshed.authorization_revision);

      const previousRevision =
        BigInt(reconciliation.revision);

      if (
        refreshedRevision < previousRevision ||
        (
          reconciliation.uncertain &&
          refreshedRevision === previousRevision
        )
      ) {
        setSubmissionError(
          "The earlier operation remains unconfirmed. Permission editing stays locked. Refresh again or escalate for administrator review.",
        );
        return;
      }

      await permissionClient.refetchQueries(
        {
          queryKey: ["administration", username],
          type: "active",
        },
        { throwOnError: true },
      );

      controller.signal.throwIfAborted();

      if (
        !mountedRef.current ||
        !navigator.onLine ||
        document.hidden
      ) return;

      const finalState =
        permissionClient.getQueryData<Permissions>([
          "administration",
          username,
          "individual-permissions",
          reconciliation.accountId,
        ]);

      if (
        !finalState ||
        finalState.account_id !== reconciliation.accountId ||
        typeof finalState.authorization_revision !== "string" ||
        !/^[1-9][0-9]{0,18}$/.test(
          finalState.authorization_revision,
        ) ||
        BigInt(finalState.authorization_revision) <
          refreshedRevision
      ) {
        throw new Error(
          "Authorization revision regressed during reconciliation.",
        );
      }

      setReconciliation(null);
      setSubmissionError("");
      setSubmissionNotice(
        "Authorization information refreshed. Review the stored grants before making another change.",
      );
    } catch {
      if (mountedRef.current) {
        setSubmissionError(
          "Permission reconciliation failed. Editing remains locked.",
        );
      }
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        if (mountedRef.current) setSaving(false);
      }
    }
  }

  const visibleCapabilities = (current?.capabilities ?? []).filter(
    (item) =>
      [item.capability, label(item.capability)].some(
        (value) => value.toLowerCase().includes(
          permissionSearch.trim().toLowerCase(),
        ),
      ),
  );

  return (
    <section className="bims-admin-panel bims-role-policy">
      <h2>Individual permissions</h2>

      {submissionError && (
        <p role="alert">{submissionError}</p>
      )}

      {submissionNotice && (
        <p role="status">{submissionNotice}</p>
      )}

      {reconciliation && (
        <div
          role="alert"
          className="bims-policy-notice"
        >
          <strong>Permission editing temporarily locked</strong>
          <p>
            {reconciliation.uncertain
              ? "The previous operation has an uncertain outcome."
              : "Updated authorization information must be verified."}
          </p>
          <p>
            Review the resulting stored grants before
            starting another permission change.
          </p>
          <button
            type="button"
            disabled={
              saving ||
              !online ||
              selected !== reconciliation.accountId
            }
            onClick={() => {
              void reconcilePermissions();
            }}
          >
            Verify current permissions
          </button>
        </div>
      )}

      {saving && (
        <p role="status">
          Processing permission change and refreshing account data...
        </p>
      )}

      {current && (
        <p
          className="bims-admin-security-note"
          role="status"
        >
          {current.permission_editing_eligible
            ? "This account is eligible for permission editing."
            : "This account is read-only for permission management."}
          {" "}
          Permission changes require a reviewed justification
          and fresh authenticator code.
        </p>
      )}
      <p>
        Select an account to review inherited role
        permissions and individually assigned access.
      </p>

      <label className="bims-permission-search">
        Search accounts
        <input
          type="search"
          value={search}
          maxLength={150}
          placeholder="Name or username"
          disabled={saving || reconciliation !== null}
          onChange={(event) => {
            setReview(null);
            setSubmissionNotice("");
            setSubmissionError("");
            setSelected(null);
            setPage(1);
            setSearch(event.target.value);
          }}
        />
      </label>

      {directory.isError ? (
        <div role="alert">
          <p>{errorMessage(directory.error)}</p>
          <button type="button" onClick={() => void directory.refetch()}>
            Retry account search
          </button>
        </div>
      ) : !directoryReady ? (
        <p role="status">
          {directory.fetchStatus === "paused"
            ? "An online connection is required."
            : "Loading accounts..."}
        </p>
      ) : (
        <>
          <div className="bims-permission-account-list">
            {directory.data.results.map((account) => (
              <button
                type="button"
                key={account.id}
                aria-pressed={selected === account.id}
                disabled={saving || reconciliation !== null}
                onClick={() => {
                  setReview(null);
                  setSubmissionNotice("");
                  setSubmissionError("");
                  setPermissionSearch("");
                  setSelected(account.id);
                }}
              >
                <strong>{account.display_name}</strong>
                <span>{account.username}</span>
                <small>
                  {account.role ? label(account.role) : "Role not assigned"}
                  {" · "}
                  {account.is_active ? "Active" : "Inactive"}
                </small>
              </button>
            ))}

            {directory.data.results.length === 0 && (
              <p>No matching accounts.</p>
            )}
          </div>

          <div className="bims-permission-pagination">
            <button
              type="button"
              disabled={saving || reconciliation !== null || !directory.data.previous}
              onClick={() => {
                setSelected(null);
                setPage((value) => Math.max(1, value - 1));
              }}
            >
              Previous
            </button>
            <span>Page {page} · {directory.data.count} accounts</span>
            <button
              type="button"
              disabled={saving || reconciliation !== null || !directory.data.next}
              onClick={() => {
                setSelected(null);
                setPage((value) => value + 1);
              }}
            >
              Next
            </button>
          </div>
        </>
      )}

      {selected !== null && directoryReady && (
        permissions.isError ? (
          <div role="alert">
            <p>{errorMessage(permissions.error)}</p>
            <button type="button" onClick={() => void permissions.refetch()}>
              Retry permissions
            </button>
          </div>
        ) : !current ? (
          <p role="status">
            {permissions.fetchStatus === "paused"
              ? "An online connection is required."
              : "Loading account permissions..."}
          </p>
        ) : (
          <>
            <div className="bims-policy-notice">
              <h3>{current.display_name}</h3>
              <p>{current.username}</p>
              <p>
                {current.role ? label(current.role) : "Role not assigned"}
                {" · "}
                {current.is_active ? "Active" : "Inactive"}
              </p>
              <p>{current.managed ? "Managed account" : "Legacy account"}</p>
              {current.protected && <p>Protected account</p>}
              {current.password_change_required && (
                <p>Password replacement required.</p>
              )}
              <button
                type="button"
                disabled={saving || reconciliation !== null}
                onClick={() => {
                  setReview(null);
                  void permissions.refetch();
                }}
              >
                Refresh permissions
              </button>
            </div>

            {current.grants_require_review && (
              <div role="alert" className="bims-policy-notice">
                Stored grants require authorization review.
              </div>
            )}

            <div className="bims-policy-counts">
              <div>
                <span>Allowed by role</span>
                <strong>
                  {current.capabilities.filter(
                    (item) => item.decision === "allowed",
                  ).length}
                </strong>
              </div>
              <div>
                <span>Restricted</span>
                <strong>
                  {current.capabilities.filter(
                    (item) => item.decision === "restricted",
                  ).length}
                </strong>
              </div>
              <div>
                <span>Stored grants</span>
                <strong>{current.grants.length}</strong>
              </div>
            </div>

            <p className="bims-policy-notice">
              Stored grants are not proof of effective access.
              Account lifecycle, record scope and server authorization
              must also permit the requested operation.
            </p>

            {!current.policy_available && (
              <p>No defined role policy is available for this account.</p>
            )}

            <label className="bims-permission-search">
              Search capabilities
              <input
                type="search"
                maxLength={150}
                value={permissionSearch}
                onChange={(event) => setPermissionSearch(event.target.value)}
              />
            </label>

            <div className="bims-policy-category">
              <h4>Role policy</h4>
              <table aria-label="Individual account role policy">
                <thead>
                  <tr>
                    <th scope="col">Capability</th>
                    <th scope="col">Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleCapabilities.map((item) => (
                    <tr key={item.capability}>
                      <td>
                        <strong>{label(item.capability)}</strong>
                        <small>{item.capability}</small>
                      </td>
                      <td data-decision={item.decision}>
                        {label(item.decision)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {visibleCapabilities.length === 0 && (
                <p>No matching role capabilities.</p>
              )}
            </div>

            <div className="bims-admin-toolbar">
              <h3>Stored individual grants</h3>
              {assignmentAllowed && (
                <button
                  type="button"
                  className="bims-admin-primary"
                  disabled={activeReview !== null}
                  onClick={() => openReview("grant")}
                >
                  Assign permission
                </button>
              )}
            </div>

            {activeReview && (
              <div>
                <PermissionChangeForm
                  key={JSON.stringify(activeReview)}
                  operation={activeReview.operation}
                  accountName={current.display_name}
                  username={current.username}
                  accountId={activeReview.accountId}
                  revision={activeReview.revision}
                  storedGrant={activeReview.storedGrant}
                  grantsRequireReview={current.grants_require_review}
                  busy={saving}
                  onCancel={() => setReview(null)}
                  onSubmit={(input) => {
                    void submitPermission(input);
                  }}
                />
              </div>
            )}

            {current.grants.length === 0 && (
              <p>No individual grants are stored for this account.</p>
            )}

            {current.grants.map((grant, index) => (
              <div
                className="bims-policy-notice"
                key={`${grant.capability}:${grant.resource}:${grant.record_id}:${index}`}
              >
                <strong>{label(grant.capability)}</strong>
                <p>
                  {grant.scope === "global"
                    ? "Global scope"
                    : "Record-specific scope"}
                </p>
                {grant.scope === "record" && (
                  <>
                    <p>Resource: {grant.resource}</p>
                    <p>Record reference: {grant.record_id}</p>
                  </>
                )}
                <p>
                  {grant.policy_compatible
                    ? "Basic policy check passed"
                    : "Requires review"}
                </p>
                {editingAllowed && (
                  <button
                    type="button"
                    className="bims-admin-danger-action"
                    disabled={activeReview !== null}
                    onClick={() => openReview("revoke", grant)}
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </>
        )
      )}

      <p className="bims-policy-footer">
        Individual permission changes are subject to
        server authorization, account lifecycle and record scope.
        Inherited role permissions remain unchanged.
      </p>
    </section>
  );
}
