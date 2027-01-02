import { Link, useLocation } from "react-router-dom";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import HealthWorkspace from "./HealthWorkspace";
import {
  api,
  cancelStaffRequests,
  getSession,
  signIn,
  validateStaffSession,
} from "./api";
import {
  formatRateLimitMessage,
  getRateLimitWaitSeconds,
  isRateLimitedError,
} from "./rateLimit";
import { clearOfflineSnapshot, offlineSnapshotInfo } from "./pwa/offlineVault";
import { announceLifecycleChange, watchLifecycleChange } from "./pwa/lifecycle";
import { OfflineRecords } from "./pwa/OfflineRecords";
import PasswordChange from "./features/administration/PasswordChange";

const MobileFieldWorkspace = lazy(
  () => import("./features/field/MobileFieldWorkspace"),
);
const Workspace = lazy(() => import("./Workspace"));
const AdministratorGate = lazy(
  () => import("./features/administration/AdministratorGate"),
);

function Login() {
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    return watchLifecycleChange("session", () => {
      setCooldownSeconds(0);
    });
  }, []);
  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((current) => (current <= 1 ? 0 : current - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds > 0]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (cooldownSeconds > 0) return;
    const data = new FormData(event.currentTarget);
    setError("");
    setPending(true);
    try {
      await signIn(String(data.get("username")), String(data.get("password")));
      await queryClient.invalidateQueries({ queryKey: ["session"] });
    } catch (failure) {
      if (isRateLimitedError(failure)) {
        const wait = getRateLimitWaitSeconds(failure);
        setCooldownSeconds(wait ?? 0);
        setError(formatRateLimitMessage(wait, "login"));
      } else {
        setError(
          "Unable to sign in. Check your credentials and connection, then try again.",
        );
      }
    } finally {
      setPending(false);
    }
  }
  return (
    <main className="login-layout">
      <section className="intro">
        <span className="seal" aria-hidden="true">
          P
        </span>
        <p className="eyebrow">PAYAHAN BARANGAY INFORMATION SYSTEM</p>
        <h1>
          A connected office.
          <br />A better served community.
        </h1>
        <p>A dedicated workspace for authorized barangay personnel.</p>
        <span className="tag">Staff access</span>
      </section>
      <section className="login-card" aria-labelledby="login-title">
        <p className="eyebrow">WELCOME BACK</p>
        <h2 id="login-title">Sign in to your workspace</h2>
        <p>Use the account provided by your system administrator.</p>
        <form onSubmit={submit}>
          <label htmlFor="username">Username</label>
          <input
            id="username"
            name="username"
            autoComplete="username"
            required
            maxLength={150}
          />
          <label htmlFor="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            maxLength={1024}
          />
          {cooldownSeconds > 0 ? (
            <p role="alert" className="error">
              {formatRateLimitMessage(cooldownSeconds, "login")}
            </p>
          ) : (
            error && (
              <p role="alert" className="error">
                {error}
              </p>
            )
          )}
          <button disabled={pending || cooldownSeconds > 0}>
            {pending ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p className="help">Need access? Contact your system administrator.</p>
      </section>
    </main>
  );
}

export default function App() {
  const client = useQueryClient();
  const location = useLocation();
  // Retry unavailable services explicitly instead of on every window focus.
  const session = useQuery({
    queryKey: ["session"],
    queryFn: async ({ signal }) => {
      const previous = client.getQueryData<
        Awaited<ReturnType<typeof getSession>>
      >(["session"]);
      let current: Awaited<ReturnType<typeof getSession>>;
      try {
        const response = await getSession(signal);
        current = response === null ? null : validateStaffSession(response);
      } catch (failure) {
        if (
          failure instanceof Error &&
          failure.name === "SessionContractError"
        ) {
          cancelStaffRequests();
          const privateQueries = {
            predicate: (query: { queryKey: readonly unknown[] }) =>
              query.queryKey[0] !== "session",
          };
          await client.cancelQueries(privateQueries);
          client.removeQueries(privateQueries);
        }
        throw failure;
      }
      signal.throwIfAborted();
      if (
        previous?.username !== current?.username ||
        previous?.health_only !== current?.health_only ||
        previous?.role !== current?.role ||
        previous?.managed !== current?.managed ||
        previous?.authorization_revision !== current?.authorization_revision ||
        previous?.password_change_required !==
          current?.password_change_required ||
        current?.password_change_required
      ) {
        cancelStaffRequests();
        const privateQueries = {
          predicate: (query: { queryKey: readonly unknown[] }) =>
            query.queryKey[0] !== "session",
        };
        await client.cancelQueries(privateQueries);
        client.removeQueries(privateQueries);
      }
      return current;
    },
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [logoutError, setLogoutError] = useState("");
  const [logoutPending, setLogoutPending] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [checkingIdentity, setCheckingIdentity] = useState(false);
  const identityRequest = useRef(0);
  const [browserOnline, setBrowserOnline] = useState(navigator.onLine);
  let invalidCachedSession = false;
  if (session.data) {
    try {
      validateStaffSession(session.data);
    } catch {
      invalidCachedSession = true;
    }
  }
  useEffect(() => {
    if (!invalidCachedSession) return;
    cancelStaffRequests();
    const privateQueries = {
      predicate: (query: { queryKey: readonly unknown[] }) =>
        query.queryKey[0] !== "session",
    };
    void client
      .cancelQueries(privateQueries)
      .then(() => client.removeQueries(privateQueries));
  }, [invalidCachedSession, client]);
  useEffect(() => {
    let disposed = false;
    const checkIdentity = () => {
      if (!navigator.onLine || document.hidden) return;
      const request = ++identityRequest.current;
      setCheckingIdentity(true);
      void session.refetch().finally(() => {
        if (!disposed && request === identityRequest.current)
          setCheckingIdentity(false);
      });
    };
    const revalidate = () => {
      if (navigator.onLine && !document.hidden) void session.refetch();
    };
    const offline = () => setBrowserOnline(false);
    const online = () => {
      setBrowserOnline(true);
      checkIdentity();
    };
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", revalidate);
    const interval = window.setInterval(revalidate, 60000);
    const unwatch = watchLifecycleChange("session", checkIdentity);
    return () => {
      disposed = true;
      unwatch();
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", revalidate);
      window.clearInterval(interval);
    };
  }, [session.refetch]);
  if (logoutPending)
    return (
      <main className="status" role="status">
        Signing out securely...
      </main>
    );
  if (checkingIdentity)
    return (
      <main className="status" role="status">
        Checking staff session...
      </main>
    );
  if (session.isPending)
    return (
      <main className="status" role="status">
        Connecting to your barangay workspace…
      </main>
    );
  if (
    invalidCachedSession ||
    ((session.data?.managed ||
      session.data?.password_change_required ||
      session.error?.name === "SessionContractError") &&
      (session.isError || session.isRefetchError || !browserOnline))
  )
    return (
      <main className="status">
        <h1>Online connection required</h1>
        <p>Managed accounts require a verified online session.</p>
        <button
          disabled={!browserOnline || session.isFetching}
          onClick={() => void session.refetch()}
        >
          Check connection
        </button>
      </main>
    );
  if (
    location.pathname === "/field/map" &&
    (session.isError || session.isRefetchError || !browserOnline)
  )
    return (
      <Suspense fallback={<p role="status">Opening field workspace...</p>}>
        <MobileFieldWorkspace offline />
      </Suspense>
    );
  if (session.isError || session.isRefetchError || !browserOnline)
    return (
      <>
        <section className="status">
          <h1>Cannot reach the staff service</h1>
          <p>
            The interface is running, but the API could not complete the
            request.
          </p>
          {import.meta.env.DEV && (
            <section>
              <h2>Start the backend</h2>
              <p>In another terminal at the repository root, run:</p>
              <pre>
                <code>
                  {
                    ".\\scripts\\python.cmd scripts/dev.py runserver 127.0.0.1:8000"
                  }
                </code>
              </pre>
              <p>
                If setup reports a PostgreSQL or missing environment error,
                follow docs/RUNNING.md. The database must be available before
                signing in.
              </p>
            </section>
          )}
          <button
            disabled={session.isFetching}
            onClick={() => session.refetch()}
          >
            {session.isFetching ? "Connecting…" : "Try again"}
          </button>
        </section>
        <OfflineRecords />
      </>
    );
  if (!session.data) return <Login />;
  async function logout(confirmed = false) {
    setLogoutError("");
    try {
      if (!confirmed && (await offlineSnapshotInfo())) {
        setConfirmLogout(true);
        return;
      }
      setConfirmLogout(false);
      setLogoutPending(true);
      cancelStaffRequests();
      await client.cancelQueries({ queryKey: ["session"] });
      await client.cancelQueries({
        predicate: (query) => query.queryKey[0] !== "session",
      });
      client.removeQueries({
        predicate: (query) => query.queryKey[0] !== "session",
      });
      await clearOfflineSnapshot();
      await api.get("auth/csrf/");
      await api.post("auth/logout/");
      client.clear();
      announceLifecycleChange("session");
    } catch {
      setLogoutError("Sign out failed. Please try again.");
    } finally {
      setLogoutPending(false);
    }
  }
  if (confirmLogout)
    return (
      <main className="status" aria-labelledby="signout-title">
        <h1 id="signout-title">Review offline work before signing out</h1>
        <p>
          Signing out removes this browser's encrypted offline copy, including
          any locations that have not synchronized. Unsynchronized locations
          cannot be recovered after removal.
        </p>
        <Link to="/field/sync" onClick={() => setConfirmLogout(false)}>
          Review pending synchronization
        </Link>
        <button onClick={() => setConfirmLogout(false)}>Keep working</button>
        <button onClick={() => void logout(true)}>
          Sign out and remove offline copy
        </button>
      </main>
    );
  if (session.data.role === "system_admin")
    return (
      <Suspense fallback={<p role="status">Opening administration...</p>}>
        <AdministratorGate
          key={`${session.data.username}:${session.data.authorization_revision}`}
          username={session.data.username}
          displayName={session.data.display_name || session.data.username}
          logout={() =>
            void logout(Boolean(session.data?.password_change_required))
          }
          logoutError={logoutError}
          passwordChangeRequired={session.data.password_change_required}
        />
      </Suspense>
    );

  if (session.data.password_change_required)
    return (
      <PasswordChange
        logout={() => void logout(true)}
        logoutError={logoutError}
      />
    );

  if (session.data.managed)
    return (
      <main className="status">
        <h1>Workspace access pending</h1>
        <p>
          Your managed account requires approved role and workspace
          authorization before operational access.
        </p>
        {logoutError && <p role="alert">{logoutError}</p>}
        <button onClick={() => void logout()}>Sign out</button>
      </main>
    );

  if (location.pathname === "/field/map" && !session.data.health_only)
    return (
      <Suspense fallback={<p role="status">Opening field workspace...</p>}>
        <MobileFieldWorkspace key={session.data.username} />
      </Suspense>
    );
  return session.data.health_only ? (
    <main className="status">
      <h1>Barangay Payahan · Healthcare administration</h1>
      <p>Signed in as {session.data.display_name || session.data.username}</p>
      <HealthWorkspace key={session.data.username} />
      <p>Your account has access to Health only.</p>
      {logoutError && <p role="alert">{logoutError}</p>}
      <button onClick={() => void logout()}>Sign out</button>
    </main>
  ) : (
    <Suspense
      fallback={
        <main className="status" role="status">
          Opening staff workspace...
        </main>
      }
    >
      <Workspace
        key={session.data.username}
        username={session.data.display_name || session.data.username}
        logout={() => void logout()}
        logoutError={logoutError}
      />
    </Suspense>
  );
}
