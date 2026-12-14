import { useLocation } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { checkServer, type Connection } from "./connection";
import { watchShell, type ShellState } from "./register";
import { mobileAccess } from "./mobileAccess";
import "./pwa.css";

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};
const shellLabels: Record<ShellState, string> = {
  development: "Open your deployed Payahan site to install the app.",
  unsupported:
    "Installation needs a supported browser and a trusted HTTPS connection.",
  preparing: "Preparing Payahan for offline opening…",
  ready:
    "Payahan can open offline. Prepared resident and household lists require your app PIN.",
  update:
    "An update is ready. Finish your work, then close all Payahan tabs and reopen the app.",
  failed: "The application shell could not update. Reconnect and check again.",
};

export default function PwaStatus() {
  const field = useLocation().pathname === "/field/map";
  useEffect(() => {
    if (!field) return;
    // Direct entry still prepares the shell even while the field menu is closed.
    const watcher = watchShell(() => {});
    return () => watcher.dispose();
  }, [field]);
  return field ? null : <ApplicationStatus />;
}

export function ApplicationStatus({
  fieldConnection,
  onCheck,
}: {
  fieldConnection?: Connection;
  onCheck?: () => void;
} = {}) {
  const phoneAccess = mobileAccess(
    window.location.protocol,
    window.location.hostname,
    window.isSecureContext,
  );
  const [connection, setConnection] = useState<Connection>("checking");
  const [shell, setShell] = useState<ShellState>("preparing");
  const [install, setInstall] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [installError, setInstallError] = useState("");
  const probe = useRef<(() => void) | null>(null);
  const worker = useRef<ReturnType<typeof watchShell> | null>(null);
  useEffect(() => {
    const watcher = watchShell(setShell);
    worker.current = watcher;
    return () => {
      watcher.dispose();
      worker.current = null;
    };
  }, []);
  useEffect(() => {
    if (fieldConnection !== undefined) return;
    let current: AbortController | null = null;
    let disposed = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      current?.abort();
      clearTimeout(timeout);
      const controller = new AbortController();
      current = controller;
      setConnection("checking");
      timeout = setTimeout(() => controller.abort(), 6000);
      void checkServer(controller.signal).then((value) => {
        if (!disposed && current === controller) {
          clearTimeout(timeout);
          setConnection(value);
        }
      });
    };
    const visible = () => {
      if (!document.hidden) check();
    };
    probe.current = check;
    check();
    const interval = setInterval(visible, 30000);
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    document.addEventListener("visibilitychange", visible);
    return () => {
      disposed = true;
      current?.abort();
      clearTimeout(timeout);
      clearInterval(interval);
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
      document.removeEventListener("visibilitychange", visible);
      probe.current = null;
    };
  }, [fieldConnection]);
  useEffect(() => {
    const prompt = (event: Event) => {
      event.preventDefault();
      setInstall(event as InstallPrompt);
    };
    const complete = () => {
      setInstalled(true);
      setInstall(null);
    };
    setInstalled(
      window.matchMedia?.("(display-mode: standalone)").matches ?? false,
    );
    window.addEventListener("beforeinstallprompt", prompt);
    window.addEventListener("appinstalled", complete);
    return () => {
      window.removeEventListener("beforeinstallprompt", prompt);
      window.removeEventListener("appinstalled", complete);
    };
  }, []);
  async function requestInstall() {
    if (!install) return;
    setInstallError("");
    try {
      await install.prompt();
      await install.userChoice;
    } catch {
      setInstallError(
        "Installation could not start. Use your browser’s install or home-screen menu.",
      );
    } finally {
      setInstall(null);
    }
  }
  const displayedConnection = fieldConnection ?? connection;
  return (
    <aside
      className="pwa-status"
      aria-label="Application connection and installation"
    >
      <div className="pwa-status-line">
        <span
          role="status"
          className={`pwa-connection pwa-connection-${displayedConnection}`}
        >
          {displayedConnection === "reachable"
            ? "Server reachable"
            : displayedConnection === "checking"
              ? "Checking server…"
              : "Server unavailable"}
        </span>
        <button
          type="button"
          onClick={() => (onCheck ? onCheck() : probe.current?.())}
        >
          Check connection
        </button>
        {install && !installed && (
          <button type="button" onClick={() => void requestInstall()}>
            Install Payahan
          </button>
        )}
      </div>
      <details>
        <summary>Installation and offline availability</summary>
        <p role="status">{shellLabels[shell]}</p>
        <p role="status">
          {phoneAccess === "trusted-https"
            ? "This browser trusts the HTTPS connection. Staff access still requires sign-in and a private barangay network."
            : phoneAccess === "development"
              ? "Localhost is for development. Open the trusted HTTPS LAN address on a phone."
              : "Phone installation and offline personal records require a browser-trusted HTTPS LAN address. Ask the barangay administrator for that address."}
        </p>
        {installed ? (
          <p>Opened as an installed app.</p>
        ) : (
          <p>
            On a trusted HTTPS connection, choose Install app in your browser
            menu. On iPhone or iPad, use Share, then Add to Home Screen. Menu
            names depend on your browser.
          </p>
        )}
        <p>
          Staff can explicitly prepare a seven-day, PIN-protected read-only
          resident and household list in Field workspace. Queued house
          coordinates use the same encrypted copy and require manual review and
          upload after reconnection.
        </p>
        {installError && <p role="alert">{installError}</p>}
        <button type="button" onClick={() => void worker.current?.check()}>
          Check for app updates
        </button>
      </details>
      {shell === "update" && (
        <p className="pwa-update" role="status">
          {shellLabels.update}
        </p>
      )}
    </aside>
  );
}
