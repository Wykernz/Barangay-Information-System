export type ShellState =
  "development" | "unsupported" | "preparing" | "ready" | "update" | "failed";

export function watchShell(
  onState: (value: ShellState) => void,
  production = import.meta.env.PROD,
) {
  let disposed = false;
  let registration: ServiceWorkerRegistration | undefined;
  let installing: ServiceWorker | null = null;
  const report = (value: ShellState) => {
    if (!disposed) onState(value);
  };
  const installed = () => {
    if (registration?.waiting) report("update");
    else if (registration?.active) report("ready");
  };
  const stateChanged = () => {
    if (installing?.state === "installed") {
      // An incumbent controller means the new worker waits for all tabs to close.
      report(navigator.serviceWorker.controller ? "update" : "ready");
    } else if (installing?.state === "redundant") report("failed");
  };
  const updateFound = () => {
    installing?.removeEventListener("statechange", stateChanged);
    installing = registration?.installing ?? null;
    installing?.addEventListener("statechange", stateChanged);
  };
  if (!production) report("development");
  else if (!window.isSecureContext || !("serviceWorker" in navigator))
    report("unsupported");
  else {
    report("preparing");
    void navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((value) => {
        if (disposed) return;
        registration = value;
        registration.addEventListener("updatefound", updateFound);
        if (registration.installing) updateFound();
        installed();
      })
      .catch(() => report("failed"));
  }
  return {
    check: async () => {
      if (!registration) return;
      try {
        await registration.update();
        installed();
      } catch {
        report("failed");
      }
    },
    dispose: () => {
      disposed = true;
      registration?.removeEventListener("updatefound", updateFound);
      installing?.removeEventListener("statechange", stateChanged);
    },
  };
}
