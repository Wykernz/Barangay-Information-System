import axios, { type InternalAxiosRequestConfig } from "axios";
import { reconcileOfflineOwner } from "./pwa/offlineVault";
import { announceLifecycleChange, watchLifecycleChange } from "./pwa/lifecycle";

// Same-origin requests let Django enforce session cookies and CSRF protection.
export const api = axios.create({
  baseURL: "/api/v1/",
  timeout: 15000,
  xsrfCookieName: "csrftoken",
  xsrfHeaderName: "X-CSRFToken",
});

const pendingRequests = new Set<AbortController>();
const requestCleanup = new WeakMap<InternalAxiosRequestConfig, () => void>();

export function cancelStaffRequests(): void {
  for (const controller of pendingRequests) controller.abort();
  pendingRequests.clear();
}

if (typeof window !== "undefined")
  watchLifecycleChange("session", cancelStaffRequests);

api.interceptors.request.use(
  (config) => {
    const controller = new AbortController();
    const original = config.signal;
    const abort = () => controller.abort();
    if (original?.aborted) abort();
    else original?.addEventListener?.("abort", abort, { once: true });
    pendingRequests.add(controller);
    requestCleanup.set(config, () => {
      pendingRequests.delete(controller);
      original?.removeEventListener?.("abort", abort);
    });
    config.signal = controller.signal;
    return config;
  },
  undefined,
  { synchronous: true },
);

function finishRequest(config?: InternalAxiosRequestConfig) {
  if (!config) return;
  requestCleanup.get(config)?.();
  requestCleanup.delete(config);
}

api.interceptors.response.use(
  (response) => {
    finishRequest(response.config);
    return response;
  },
  (error: unknown) => {
    if (axios.isAxiosError(error)) finishRequest(error.config);
    // A domain 403 can mean missing permission. Recheck identity only for 401;
    // session endpoint failures are already handled by getSession.
    if (
      axios.isAxiosError(error) &&
      error.response?.status === 401 &&
      !error.config?.url?.includes("session/") &&
      !error.config?.url?.includes("auth/")
    ) {
      announceLifecycleChange("session");
    }
    return Promise.reject(error);
  },
);

export type StaffSession = {
  username: string;
  display_name?: string;
  health_only?: boolean;
  role?: string | null;
  authorization_revision?: string | null;
  password_change_required?: boolean;
};

export async function getSession(
  signal?: AbortSignal,
): Promise<StaffSession | null> {
  try {
    const session = (
      await api.get<StaffSession>("session/", signal ? { signal } : undefined)
    ).data;
    signal?.throwIfAborted();
    await reconcileOfflineOwner(
      session.health_only || session.role || session.password_change_required
        ? null
        : session.username,
      signal,
    );
    signal?.throwIfAborted();
    return session;
  } catch (error) {
    signal?.throwIfAborted();
    if (
      axios.isAxiosError(error) &&
      [401, 403].includes(error.response?.status ?? 0)
    ) {
      await reconcileOfflineOwner(null, signal);
      // Only authentication failures should send the user to the login screen.
      return null;
    }
    throw error;
  }
}

export async function signIn(username: string, password: string) {
  // Obtain Django's CSRF cookie before posting credentials.
  await api.get("auth/csrf/");
  await api.post("auth/login/", { username, password });
  announceLifecycleChange("session");
}
