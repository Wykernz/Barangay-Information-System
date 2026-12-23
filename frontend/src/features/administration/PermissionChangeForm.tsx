import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import axios from "axios";
import { api } from "../../api";

export type PermissionOperation = "grant" | "revoke";

export type PermissionChangeInput = {
  capability: string;
  resource: string;
  record_id: string | null;
  expected_revision: string;
  reason: string;
  code: string;
  review_confirmed: true;
};

export type StoredPermissionGrant = {
  capability: string;
  resource: string;
  record_id: string | null;
  policy_compatible: boolean;
};

type Props = {
  operation: PermissionOperation;
  accountName: string;
  username: string;
  revision: string;
  accountId?: number;
  storedGrant?: StoredPermissionGrant;
  grantsRequireReview?: boolean;
  busy: boolean;
  previewOnly?: boolean;
  onCancel: () => void;
  onSubmit: (input: PermissionChangeInput) => void;
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function PermissionChangeForm({
  operation,
  accountName,
  username,
  revision,
  accountId,
  storedGrant,
  grantsRequireReview = false,
  busy,
  previewOnly = false,
  onCancel,
  onSubmit,
}: Props) {
  const heading = useId();
  const [reference, setReference] = useState("");
  const [resident, setResident] = useState<{
    recordId: string;
    reference: string;
    displayName: string;
  } | null>(null);

  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const lookupRequest = useRef<AbortController | null>(null);

  const normalizedReference = reference.trim().toUpperCase();
  const validReference = /^RES-[0-9A-F]{10}$/.test(
    normalizedReference,
  );
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [riskReviewed, setRiskReviewed] = useState(false);

  const isRevocation = operation === "revoke";
  const requiresRiskReview =
    isRevocation &&
    (grantsRequireReview ||
      storedGrant?.policy_compatible === false);

  const capability = isRevocation
    ? storedGrant?.capability ?? ""
    : "resident.view";

  const resource = isRevocation
    ? storedGrant?.resource ?? ""
    : "resident";

  const capabilityLabel =
    capability === "resident.view"
      ? "View resident records"
      : capability;

  const scopeLabel =
    isRevocation && storedGrant?.record_id === null
      ? "Global grant"
      : "One specific record";

  useEffect(() => {
    function clearReview() {
      lookupRequest.current?.abort();
      lookupRequest.current = null;
      setLookingUp(false);
      setResident(null);
      setReference("");
      setLookupError("");
      setCode("");
      setReason("");
      setReviewed(false);
      setRiskReviewed(false);
    }

    function visibilityChanged() {
      if (document.hidden) clearReview();
    }

    window.addEventListener("offline", clearReview);
    document.addEventListener(
      "visibilitychange",
      visibilityChanged,
    );

    return () => {
      lookupRequest.current?.abort();
      lookupRequest.current = null;
      window.removeEventListener("offline", clearReview);
      document.removeEventListener(
        "visibilitychange",
        visibilityChanged,
      );
    };
  }, []);

  const validRevision =
    /^[1-9][0-9]{0,18}$/.test(revision) &&
    (revision.length < 19 ||
      revision < "9223372036854775807");

  const justification = reason.trim();
  const validReason =
    justification.length >= 10 &&
    justification.length <= 500 &&
    !Array.from(justification).some((character) => {
      const value = character.charCodeAt(0);
      return value < 32 || value === 127;
    });

  const identifier = isRevocation
    ? storedGrant?.record_id ?? ""
    : resident?.recordId ?? "";

  const validScope = isRevocation
    ? storedGrant !== undefined &&
      capability.length > 0 &&
      capability.length <= 64 &&
      resource.length <= 64 &&
      (
        storedGrant.record_id === null
          ? resource === ""
          : resource.length > 0 &&
            uuidPattern.test(storedGrant.record_id) &&
            storedGrant.record_id ===
              storedGrant.record_id.toLowerCase()
      )
    : resident !== null &&
      resident.reference === normalizedReference &&
      uuidPattern.test(identifier);

  const valid =
    !lookingUp &&
    validRevision &&
    validScope &&
    validReason &&
    /^[0-9]{6}$/.test(code) &&
    reviewed && (!requiresRiskReview || riskReviewed);

  async function findResident() {
    if (
      isRevocation ||
      previewOnly ||
      busy ||
      lookingUp ||
      lookupRequest.current ||
      typeof accountId !== "number" ||
      !Number.isSafeInteger(accountId) ||
      accountId <= 0 ||
      !validRevision ||
      !validReference ||
      !navigator.onLine ||
      document.hidden
    ) return;

    const controller = new AbortController();
    lookupRequest.current = controller;

    setLookingUp(true);
    setResident(null);
    setLookupError("");
    setReviewed(false);
    setReason("");
    setCode("");

    try {
      await api.get("auth/csrf/", {
        signal: controller.signal,
      });

      controller.signal.throwIfAborted();

      const response = await api.post<unknown>(
        `administration/accounts/${accountId}/permissions/resident-lookup/`,
        {
          reference: normalizedReference,
          expected_revision: revision,
        },
        { signal: controller.signal },
      );

      controller.signal.throwIfAborted();

      if (!navigator.onLine || document.hidden) return;

      if (
        response.status !== 200 ||
        typeof response.data !== "object" ||
        response.data === null
      ) {
        throw new Error("Invalid resident response.");
      }

      const data = response.data as Record<string, unknown>;

      if (
        data.account_id !== accountId ||
        data.authorization_revision !== revision ||
        data.capability !== "resident.view" ||
        data.resource !== "resident" ||
        data.reference !== normalizedReference ||
        typeof data.record_id !== "string" ||
        !uuidPattern.test(data.record_id) ||
        data.record_id !== data.record_id.toLowerCase() ||
        typeof data.display_name !== "string" ||
        !data.display_name.trim()
      ) {
        throw new Error("Invalid resident response.");
      }

      setResident({
        recordId: data.record_id,
        reference: normalizedReference,
        displayName: data.display_name,
      });
    } catch (error) {
      if (controller.signal.aborted) return;

      const status = axios.isAxiosError(error)
        ? error.response?.status
        : undefined;

      setLookupError(
        status === 404
          ? "Resident reference unavailable."
          : status === 409
            ? "Permission state changed. Cancel and refresh the account."
            : status === 429
              ? "Too many requests. Wait before trying again."
              : status === 401 || status === 403
                ? "Administrator authorization could not be verified."
                : "Resident lookup unavailable.",
      );
    } finally {
      if (lookupRequest.current === controller) {
        lookupRequest.current = null;
        setLookingUp(false);
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (
      !valid ||
      previewOnly ||
      busy ||
      !navigator.onLine ||
      document.hidden
    ) {
      return;
    }

    const payload: PermissionChangeInput = {
      capability,
      resource,
      record_id: isRevocation
        ? storedGrant!.record_id
        : identifier.toLowerCase(),
      expected_revision: revision,
      reason: justification,
      code,
      review_confirmed: true,
    };

    setCode("");
    setReason("");
    setReviewed(false);
    setRiskReviewed(false);

    onSubmit(payload);
  }

  return (
    <form
      className="bims-admin-form bims-admin-form-panel bims-reactivation"
      aria-labelledby={heading}
      autoComplete="off"
      onSubmit={submit}
    >
      <h3 id={heading}>
        {operation === "grant"
          ? "Assign individual permission"
          : "Revoke individual permission"}
      </h3>

      <div className="bims-admin-form-identity">
        <small>Account holder</small>
        <strong>{accountName}</strong>
        <span>{username}</span>
        <small>Permission</small>
        <span>{capabilityLabel}</span>
        <small>Scope</small>
        <span>{scopeLabel}</span>
        {isRevocation && storedGrant?.resource && (
          <>
            <small>Resource</small>
            <span>{storedGrant.resource}</span>
          </>
        )}
      </div>

      <p className="bims-admin-security-note">
        Changing this permission invalidates the
        account holder's existing sessions.
        Role permissions remain unchanged.
      </p>

      {isRevocation ? (
        <div className="bims-admin-form-identity">
          <small>Stored record identifier</small>
          <span>
            {storedGrant?.record_id ??
              "Not applicable — global grant"}
          </span>
        </div>
      ) : (
        <>
          <label>
            Resident reference number
            <input
              maxLength={20}
              placeholder="RES-XXXXXXXXXX"
              autoComplete="off"
              value={reference}
              disabled={busy || lookingUp}
              onChange={(event) => {
                setReference(event.target.value.toUpperCase());
                setResident(null);
                setLookupError("");
                setReviewed(false);
                setReason("");
                setCode("");
              }}
            />
          </label>

          <button
            type="button"
            disabled={
              busy ||
              lookingUp ||
              previewOnly ||
              !validReference
            }
            onClick={() => void findResident()}
          >
            {lookingUp ? "Finding resident..." : "Find resident"}
          </button>

          <small>
            Enter the exact resident reference number.
            Resident browsing is not available in administration.
          </small>

          {lookupError && (
            <p role="alert">{lookupError}</p>
          )}

          {resident && (
            <div className="bims-admin-form-identity" role="status">
              <small>Selected resident</small>
              <strong>{resident.displayName}</strong>
              <span>{resident.reference}</span>
              <small>Access scope</small>
              <span>One resident record</span>
            </div>
          )}
        </>
      )}

      {requiresRiskReview && (
        <div className="bims-admin-security-note">
          <strong>Authorization review required</strong>
          <p>
            Removing an incompatible grant may restore
            account access that was previously blocked.
            Other valid permissions and inherited role
            permissions may become usable again.
          </p>
          <label className="bims-review-confirmation">
            <input
              type="checkbox"
              required
              checked={riskReviewed}
              disabled={busy}
              onChange={(event) =>
                setRiskReviewed(event.target.checked)
              }
            />
            I understand that this revocation may
            restore previously blocked access.
          </label>
        </div>
      )}

      <label>
        Reason for permission change
        <textarea
          required
          rows={3}
          minLength={10}
          maxLength={500}
          value={reason}
          disabled={busy}
          onChange={(event) => {
            setReason(event.target.value);
            setReviewed(false);
          }}
        />
      </label>

      <label className="bims-review-confirmation">
        <input
          type="checkbox"
          required
          checked={reviewed}
          disabled={busy}
          onChange={(event) =>
            setReviewed(event.target.checked)
          }
        />
        I have reviewed the account, permission,
        scope and justification.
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
          required
          disabled={busy}
          value={code}
          onChange={(event) =>
            setCode(
              event.target.value
                .replace(/[^0-9]/g, "")
                .slice(0, 6),
            )
          }
        />
      </label>

      <small>
        Use a fresh six-digit authenticator code.
      </small>

      <div className="bims-admin-actions">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>

        <button
          type="submit"
          className={
            operation === "revoke"
              ? "bims-admin-danger-action"
              : "bims-admin-primary"
          }
          disabled={previewOnly || busy || !valid}
        >
          {busy
            ? "Saving..."
            : operation === "grant"
              ? "Confirm assignment"
              : "Confirm revocation"}
        </button>
      </div>
    </form>
  );
}
