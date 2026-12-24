import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import { api } from "../../api";
import AdministratorWorkspace from "./AdministratorWorkspace";
import PasswordChange from "./PasswordChange";
import "./administrator-mfa.css";

type MFAStatus = {
  enrolled: boolean;
  verified: boolean;
  challenge_valid: boolean;
};

type Props = {
  username: string;
  displayName: string;
  logout: () => void;
  logoutError?: string;
  passwordChangeRequired?: boolean;
};

export default function AdministratorGate(props: Props) {
  const client = useQueryClient();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [online, setOnline] = useState(navigator.onLine);
  const [reconnecting, setReconnecting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const pending = useRef<AbortController | null>(null);

  const status = useQuery({
    queryKey: ["administrator-mfa", props.username],
    queryFn: async ({ signal }) => {
      const result = (
        await api.get<MFAStatus>("administration/mfa/status/", { signal })
      ).data;

      if (
        typeof result.enrolled !== "boolean" ||
        typeof result.verified !== "boolean" ||
        typeof result.challenge_valid !== "boolean" ||
        (result.verified && !result.enrolled) ||
        (result.verified && result.challenge_valid)
      ) {
        throw new Error("Invalid authenticator status.");
      }

      return result;
    },
    enabled: online && !signingOut,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 30000,
  });

  const authorized =
    online &&
    !reconnecting &&
    !signingOut &&
    status.isSuccess &&
    !status.isError &&
    status.isFetchedAfterMount &&
    status.data.enrolled === true &&
    status.data.verified === true;

  const expired =
    status.isSuccess &&
    status.data.enrolled &&
    !status.data.verified &&
    !status.data.challenge_valid;

  useEffect(() => {
    function disconnected() {
      pending.current?.abort();
      setOnline(false);
      setReconnecting(true);
      setCode("");
      setBusy(false);
    }

    function connected() {
      setReconnecting(true);
      setOnline(true);
    }

    window.addEventListener("offline", disconnected);
    window.addEventListener("online", connected);

    return () => {
      window.removeEventListener("offline", disconnected);
      window.removeEventListener("online", connected);
    };
  }, [client, props.username]);

  useEffect(() => {
    if (!online || !reconnecting || signingOut) return;

    let disposed = false;

    void status.refetch().finally(() => {
      if (!disposed && navigator.onLine) {
        setReconnecting(false);
      }
    });

    return () => {
      disposed = true;
    };
  }, [online, reconnecting, signingOut, status.refetch]);

  useEffect(() => {
    const filters = {
      queryKey: ["administration", props.username],
    };

    function clearPrivateData() {
      void client.cancelQueries(filters);
      client.removeQueries(filters);
    }

    if (!authorized) clearPrivateData();

    return clearPrivateData;
  }, [authorized, client, props.username]);

  useEffect(() => {
    return () => pending.current?.abort();
  }, []);

  useEffect(() => {
    if (props.logoutError) setSigningOut(false);
  }, [props.logoutError]);

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (
      !online ||
      reconnecting ||
      signingOut ||
      pending.current ||
      !/^[0-9]{6}$/.test(code) ||
      status.data?.enrolled !== true ||
      status.data?.challenge_valid !== true ||
      status.isError
    ) {
      return;
    }

    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");

    const submittedCode = code;
    setCode("");

    try {
      await api.get("auth/csrf/", {
        signal: controller.signal,
      });

      controller.signal.throwIfAborted();

      await api.post(
        "administration/mfa/verify/",
        { code: submittedCode },
        { signal: controller.signal },
      );

      controller.signal.throwIfAborted();

      await client.cancelQueries({
        queryKey: ["administration", props.username],
      });

      client.removeQueries({
        queryKey: ["administration", props.username],
      });

      controller.signal.throwIfAborted();

      const result = await status.refetch();

      if (
        result.isError ||
        result.data?.enrolled !== true ||
        result.data?.verified !== true
      ) {
        setError("Verification could not be confirmed. Check access again.");
      }
    } catch (failure) {
      if (controller.signal.aborted) return;

      const httpStatus = axios.isAxiosError(failure)
        ? failure.response?.status
        : undefined;

      if (httpStatus === 429) {
        setError("Too many attempts. Wait before trying again.");
      } else if (httpStatus === 403) {
        setError(
          "Verification failed. Use a new authenticator code or sign in again.",
        );
      } else if (httpStatus === 401) {
        setError("Your session expired. Sign in again.");
      } else {
        setError(
          "Verification is temporarily unavailable. Check access again.",
        );
      }
    } finally {
      pending.current = null;

      if (!controller.signal.aborted) {
        setBusy(false);
      }
    }
  }

  function signOut() {
    pending.current?.abort();
    setSigningOut(true);
    setBusy(false);
    setCode("");
    setError("");
    props.logout();
  }

  if (authorized) {
    if (props.passwordChangeRequired)
      return (
        <PasswordChange logout={signOut} logoutError={props.logoutError} />
      );
    return <AdministratorWorkspace {...props} logout={signOut} />;
  }

  return (
    <main className="bims-mfa">
      <div className="bims-mfa-shell">
        <header className="bims-mfa-brand">
          <strong>BIMS</strong>
          <span>System administration</span>
        </header>

        <section className="bims-mfa-panel" aria-labelledby="mfa-heading">
          <h1 id="mfa-heading">
            {expired ? "Your session has expired" : "Verify your identity"}
          </h1>
          <p className="bims-mfa-muted">Signed in as {props.displayName}</p>

          {signingOut ? (
            <p role="status">Signing out...</p>
          ) : !online ? (
            <p role="alert">
              Administrator access requires an internet connection.
            </p>
          ) : reconnecting || status.isPending || status.isFetching ? (
            <p role="status">Checking authenticator access...</p>
          ) : status.isError ? (
            <p role="alert">
              Administrator authentication is unavailable. Check access again or
              contact your system operator.
            </p>
          ) : !status.data?.enrolled ? (
            <p role="alert">
              Your authenticator has not been configured. Contact your
              authorized system operator.
            </p>
          ) : expired ? (
            <p role="alert">
              For your security, sign in again to continue accessing your
              administrator workspace.
            </p>
          ) : (
            <form onSubmit={verify}>
              <p>
                Enter the six-digit code from your authenticator application.
              </p>

              <label htmlFor="administrator-code">Authenticator code</label>

              <input
                id="administrator-code"
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="000000"
                value={code}
                disabled={busy}
                required
                onChange={(event) => {
                  setCode(
                    event.target.value.replace(/[^0-9]/g, "").slice(0, 6),
                  );
                  setError("");
                }}
              />

              <button
                className="bims-mfa-primary"
                type="submit"
                disabled={busy || code.length !== 6}
              >
                {busy ? "Verifying..." : "Verify and continue"}
              </button>
            </form>
          )}

          {error && <p role="alert">{error}</p>}
          {props.logoutError && <p role="alert">{props.logoutError}</p>}

          <div className="bims-mfa-actions">
            <button
              type="button"
              disabled={busy || status.isFetching || !online || signingOut}
              onClick={() => {
                setError("");
                void status.refetch();
              }}
            >
              Check access again
            </button>

            <button type="button" onClick={signOut} disabled={signingOut}>
              {expired ? "Return to sign in" : "Sign out"}
            </button>
          </div>

          <footer>
            Two-factor authentication is required for system administration.
          </footer>
        </section>

        <p className="bims-mfa-footer">
          Barangay Information Management System
        </p>
      </div>
    </main>
  );
}
